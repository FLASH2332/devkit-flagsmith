import { execFile } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { findTypos, renderWorkflow, repoFromRemote, WORKFLOW_FILE, WORKFLOW_SECRETS, writeWorkflow } from "@flagsmith-devkit/core";
import { openWorkflowPullRequest, commitWorkflow } from "../github-workflow.js";
import type { FlagStore } from "../state.js";

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, timeout: 5000 })).stdout.trim();

/** Replace every call that uses a mistyped key. `key` limits it to one typo. */
async function fixTypos(store: FlagStore, key?: string, to?: string): Promise<void> {
  if (!store.snapshot) throw new Error("Flags are not loaded yet.");
  await store.refresh({ quiet: true });
  const used = store.refs.filter((r) => r.kind === "call" && (!key || r.key === key)).map((r) => r.key);
  const typos = findTypos(store.snapshot.flags, used);
  if (!typos.length) return void vscode.window.showInformationMessage("No mistyped flag keys with a close match.");

  // A hover link names the replacement; otherwise ask.
  const direct = to !== undefined && typos.some((t) => t.key === key && t.suggestions.includes(to));
  const picked = direct ? { from: key!, to: to! } : await vscode.window.showQuickPick(
    typos.flatMap((t) =>
      t.suggestions.map((s) => {
        const count = store.refs.filter((r) => r.kind === "call" && r.key === t.key).length;
        return { label: `${t.key}  $(arrow-right)  ${s}`, description: `${count} place${count === 1 ? "" : "s"}${t.exists ? " · also created in Flagsmith by init" : ""}`, from: t.key, to: s };
      }),
    ),
    { placeHolder: "Which typo should be fixed everywhere?" },
  );
  if (!picked) return;

  const edit = new vscode.WorkspaceEdit();
  const docs: vscode.TextDocument[] = [];
  for (const file of new Set(store.refs.filter((r) => r.key === picked.from).map((r) => r.file))) {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(`${store.ws!.root}/${file}`));
    docs.push(doc);
    // Re-scan the open text so unsaved edits don't shift the ranges.
    for (const ref of store.docRefs(doc)) {
      if (ref.key === picked.from && ref.kind === "call") edit.replace(doc.uri, store.refRange(ref), picked.to);
    }
  }
  const total = edit.entries().reduce((n, [, edits]) => n + edits.length, 0);
  const ok = await vscode.window.showWarningMessage(
    `Replace "${picked.from}" with "${picked.to}" in ${total} place(s) across ${docs.length} file(s)?`,
    { modal: true },
    "Replace",
  );
  if (ok !== "Replace" || !(await vscode.workspace.applyEdit(edit))) return;
  await Promise.all(docs.map((d) => d.save()));
  await store.refresh({ quiet: true });
  void vscode.window.showInformationMessage(`Fixed ${total} reference(s) to "${picked.to}".`);
}

/** Show the workflow, sign in to GitHub and, only on a click, push it. */
async function setupWorkflow(store: FlagStore): Promise<void> {
  if (!store.ws) throw new Error("Set up this project first.");
  const root = store.ws.root;
  let repoRoot = root;
  let repo: string | undefined = store.ws.config.github.repo;
  try {
    repoRoot = await git(root, "rev-parse", "--show-toplevel");
    repo ??= repoFromRemote(await git(root, "remote", "get-url", "origin"));
  } catch {
    /* no git repository or remote: only a local file is possible */
  }
  const workingDirectory = relative(repoRoot, root).replace(/\\/g, "/") || ".";
  const content = renderWorkflow({ workingDirectory });
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language: "yaml" }), { preview: true });

  const PR = "Sign in and open a pull request";
  const COMMIT = "Sign in and commit to the default branch";
  const LOCAL = "Only save the file here";
  const choice = await vscode.window.showQuickPick(repo ? [PR, COMMIT, LOCAL] : [LOCAL], {
    placeHolder: repo ? `Add ${WORKFLOW_FILE} to ${repo}?` : "No GitHub remote found",
    ignoreFocusOut: true,
  });
  if (!choice) return;
  if (choice === LOCAL) {
    const written = writeWorkflow(repoRoot, { workingDirectory });
    return void vscode.window.showInformationMessage(written ? `Wrote ${WORKFLOW_FILE}.` : `${WORKFLOW_FILE} already exists; left unchanged.`);
  }

  const session = await vscode.authentication.getSession("github", ["repo", "workflow"], { createIfNone: true });
  const ok = await vscode.window.showWarningMessage(
    `Push ${WORKFLOW_FILE} to ${repo} as ${session.account.label} (${choice === PR ? "new branch and pull request" : "commit on the default branch"})?`,
    { modal: true },
    "Push",
  );
  if (ok !== "Push") return;
  const push = choice === PR ? openWorkflowPullRequest : commitWorkflow;
  const url = await push({ repo: repo!, token: session.accessToken, content });
  const next = await vscode.window.showInformationMessage(
    `Workflow pushed. Add the secrets ${WORKFLOW_SECRETS.join(" and ")} on GitHub; DevKit never sends them.`,
    "Add secrets",
    "View on GitHub",
  );
  if (next === "Add secrets") await vscode.env.openExternal(vscode.Uri.parse(`https://github.com/${repo}/settings/secrets/actions`));
  if (next === "View on GitHub") await vscode.env.openExternal(vscode.Uri.parse(url));
}

export function registerProjectCommands(store: FlagStore): vscode.Disposable {
  const text = (a: unknown) => (typeof a === "string" ? a : undefined);
  const reg = (id: string, fn: (arg?: string, second?: string) => Promise<void>) =>
    vscode.commands.registerCommand(`flagsmithDevkit.${id}`, async (arg?: unknown, second?: unknown) => {
      try {
        await fn(text(arg), text(second));
      } catch (err) {
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
      }
    });
  return vscode.Disposable.from(
    reg("fixTypos", (key, to) => fixTypos(store, key, to)),
    reg("setupWorkflow", () => setupWorkflow(store)),
  );
}
