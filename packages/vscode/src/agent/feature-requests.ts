import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { listFeatureRequests, repoFromRemote, type FeatureRequest } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";
import { planWithAgentPrompt, selectNewIssues } from "./issues.js";

const SEEN_KEY = "flagsmithDevkit.seenIssues";
const FIRST_CHECK_MS = 10_000;
const INTERVAL_MS = 5 * 60_000;
const MAX_INTERVAL_MS = 60 * 60_000;

const run = promisify(execFile);

async function repoOf(root: string, configured: string | undefined): Promise<string | undefined> {
  if (configured) return configured;
  try {
    const { stdout } = await run("git", ["remote", "get-url", "origin"], { cwd: root, timeout: 5000 });
    return repoFromRemote(stdout);
  } catch {
    return undefined;
  }
}

/** GitHub sign-in from VS Code (never prompts), else GITHUB_TOKEN, else unauthenticated. */
async function githubToken(): Promise<string | undefined> {
  try {
    const session = await vscode.authentication.getSession("github", ["repo"], { createIfNone: false });
    if (session) return session.accessToken;
  } catch {
    /* no GitHub auth provider */
  }
  return process.env.GITHUB_TOKEN || undefined;
}

/** Open the chat in agent mode with a planning prompt; copy it to the clipboard if that fails. */
async function planWithAgent(issue: FeatureRequest): Promise<void> {
  const query = planWithAgentPrompt(issue.number, issue.url);
  try {
    await vscode.commands.executeCommand("workbench.action.chat.open", { query, mode: "agent" });
  } catch {
    await vscode.env.clipboard.writeText(query);
    void vscode.window.showInformationMessage("Couldn't open the chat view. The planning prompt is on your clipboard: paste it into your agent.");
  }
}

async function offer(issue: FeatureRequest): Promise<void> {
  const pick = await vscode.window.showInformationMessage(`Feature request #${issue.number}: ${issue.title}`, "Plan with agent", "Open issue");
  if (pick === "Plan with agent") await planWithAgent(issue);
  else if (pick === "Open issue") await vscode.env.openExternal(vscode.Uri.parse(issue.url));
}

/**
 * Feature 8 in the editor: polls GitHub for open issues with `github.featureLabel` and offers to
 * plan each new one with the agent. Fails quietly (and backs off) unless run by hand.
 */
export class FeatureRequests implements vscode.Disposable {
  private timer?: NodeJS.Timeout;
  private failures = 0;
  private running = false;
  private disposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: FlagStore,
    private readonly log: (msg: string) => void,
  ) {
    this.schedule(FIRST_CHECK_MS);
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    if (!this.disposed) this.timer = setTimeout(() => void this.check(false).catch(() => undefined), ms);
  }

  async check(manual: boolean): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const ws = this.store.ws;
      if (!ws) {
        if (manual) throw new Error("No .flagsmith-devkit.json loaded in this workspace.");
        return;
      }
      const repo = await repoOf(ws.root, ws.config.github.repo);
      if (!repo) {
        this.log("Feature requests: no github.repo in .flagsmith-devkit.json and no GitHub origin remote; skipping.");
        if (manual) throw new Error("Set github.repo in .flagsmith-devkit.json (or add a GitHub origin remote).");
        return;
      }
      const label = ws.config.github.featureLabel;
      const issues = await listFeatureRequests({ repo, label, token: await githubToken() });
      this.failures = 0;
      const all = this.context.globalState.get<Record<string, number[]>>(SEEN_KEY, {});
      const { fresh, seen } = selectNewIssues(issues, all[repo]);
      await this.context.globalState.update(SEEN_KEY, { ...all, [repo]: seen });
      this.log(`Feature requests: ${issues.length} open with label "${label}" in ${repo}, ${fresh.length} new.`);
      for (const issue of fresh) void offer(issue);
      if (manual && !fresh.length) await this.pickOpen(repo, label, issues);
    } catch (err) {
      this.failures++;
      this.log(`Feature requests: ${(err as Error).message}`);
      if (manual) throw err;
    } finally {
      this.running = false;
      this.schedule(Math.min(INTERVAL_MS * 2 ** this.failures, MAX_INTERVAL_MS));
    }
  }

  private async pickOpen(repo: string, label: string, issues: FeatureRequest[]): Promise<void> {
    const summary = `No new feature requests in ${repo} (label "${label}", ${issues.length} open).`;
    if (!issues.length) return void vscode.window.showInformationMessage(summary);
    if ((await vscode.window.showInformationMessage(summary, "Pick one")) !== "Pick one") return;
    const picked = await vscode.window.showQuickPick(
      issues.map((i) => ({ label: `#${i.number} ${i.title}`, detail: i.body.split("\n")[0]?.slice(0, 120) || undefined, issue: i })),
      { placeHolder: "Feature request to plan with the agent", matchOnDetail: true },
    );
    if (picked) await planWithAgent(picked.issue);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }
}
