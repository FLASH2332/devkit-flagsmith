import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  createClient,
  fetchSnapshot,
  findStale,
  removeFlagWithModel,
  scanWorkspace,
  type Finding,
  type FlagSnapshot,
  type LlmClient,
  type Workspace,
} from "@flagsmith-devkit/core";
import { repoPath } from "./data.js";
import { createBranch, defaultBranch, getFile, putFile, type Octokit } from "./gh.js";

export const STALE_ISSUE_TITLE = "Stale feature flags";
const MAX_PRS = 3;

const esc = (s: string) => s.replace(/\|/g, "\\|");

/** "on"/"off" when the flag has the same state and no segment overrides in every environment, else null. */
export function uniformState(snapshot: FlagSnapshot, flag: string): "on" | "off" | null {
  const states = Object.values(snapshot.flags.find((f) => f.name === flag)?.states ?? {});
  if (!states.length || states.some((s) => s.segmentOverrides > 0)) return null;
  if (states.every((s) => s.enabled)) return "on";
  if (states.every((s) => !s.enabled)) return "off";
  return null;
}

/** `stale-cleanup` mode (scheduled, default branch checkout): issue without a model, removal PRs with one. */
export async function runStaleCleanup(ws: Workspace, gh: Octokit, llm: LlmClient | null, dir: string): Promise<void> {
  const snapshot = await fetchSnapshot(createClient(ws), ws.config.projectId);
  const refs = await scanWorkspace(ws.root, ws.config, snapshot.flags.map((f) => f.name));
  const maxAgeDays = ws.config.conventions.maxAgeDays ?? ws.config.stale.maxAgeDays;
  const stale = findStale(snapshot, refs, { maxAgeDays }).filter((f) => f.check === "stale" && f.flag);
  core.info(`${stale.length} stale flag(s) older than ${maxAgeDays} days.`);

  if (!llm) {
    await upsertStaleIssue(gh, stale, maxAgeDays);
    return;
  }

  const opened: string[] = [];
  const mixed: string[] = [];
  const failed: string[] = [];
  const base = stale.length ? await defaultBranch(gh) : undefined;
  for (const f of stale) {
    if (opened.length >= MAX_PRS) break;
    const flag = f.flag!;
    const keep = uniformState(snapshot, flag);
    if (!keep) {
      mixed.push(flag);
      continue;
    }
    // The checkout is the trusted default branch, so reading files from disk is fine here.
    const files = [...new Set((f.refs ?? refs.filter((r) => r.key === flag)).map((r) => r.file))];
    const changes: { path: string; content: string }[] = [];
    let ok = true;
    for (const file of files) {
      const content = readFileSync(join(ws.root, file), "utf8");
      const next = await removeFlagWithModel(llm, { path: file, content }, flag, keep);
      if (!next) {
        failed.push(`${flag} (${file}: ${llm.lastError ?? "no usable reply"})`);
        ok = false;
        break;
      }
      changes.push({ path: repoPath(dir, file), content: next });
    }
    if (!ok || !changes.length || !base) continue;
    const pr = await openRemovalPr(gh, base, flag, keep, changes);
    if (pr) opened.push(`${flag}: ${pr}`);
    else failed.push(`${flag} (branch chore/remove-flag-${flag} already exists)`);
  }

  const summary = [
    "## Stale flag cleanup",
    "",
    `Opened ${opened.length} PR(s)${opened.length ? ":" : "."}`,
    ...opened.map((o) => `- ${o}`),
    ...(mixed.length ? ["", `Skipped (state differs between environments or has segment overrides): ${mixed.join(", ")}`] : []),
    ...(failed.length ? ["", "Not removed:", ...failed.map((x) => `- ${x}`)] : []),
    ...(stale.length > MAX_PRS ? ["", `At most ${MAX_PRS} PRs per run; the rest wait for the next run.`] : []),
  ].join("\n");
  core.info(summary);
  await core.summary.addRaw(summary).write();
}

async function upsertStaleIssue(gh: Octokit, stale: Finding[], maxAgeDays: number): Promise<void> {
  const { owner, repo } = github.context.repo;
  const issues = await gh.paginate(gh.rest.issues.listForRepo, { owner, repo, state: "open", per_page: 100 });
  const existing = issues.find((i) => !i.pull_request && i.title === STALE_ISSUE_TITLE);
  if (!stale.length && !existing) {
    core.info("No stale flags; no issue needed.");
    return;
  }
  const body = stale.length
    ? [
        `These flags are older than ${maxAgeDays} days and have the same state in every environment, so they are removal candidates.`,
        "",
        "| Flag | Status | Used in |",
        "|---|---|---|",
        ...stale.map((f) => {
          const files = [...new Set((f.refs ?? []).map((r) => `\`${r.file}:${r.line}\``))];
          return `| \`${esc(f.flag!)}\` | ${esc(f.message)} | ${esc(files.join(", "))} |`;
        }),
        "",
        "Configure a model (`DEVKIT_LLM_API_KEY` or `use-github-models: true`) to have DevKit open removal PRs.",
        "",
        "<sub>Updated by Flagsmith DevKit stale-cleanup</sub>",
      ].join("\n")
    : "No stale flags right now. 🎉\n\n<sub>Updated by Flagsmith DevKit stale-cleanup</sub>";
  if (existing) await gh.rest.issues.update({ owner, repo, issue_number: existing.number, body });
  else await gh.rest.issues.create({ owner, repo, title: STALE_ISSUE_TITLE, body });
  core.info(`${existing ? "Updated" : "Opened"} issue "${STALE_ISSUE_TITLE}".`);
}

/** Push the changed files to `chore/remove-flag-<flag>` and open a PR. Null when the branch exists. */
async function openRemovalPr(
  gh: Octokit,
  base: { name: string; sha: string },
  flag: string,
  keep: "on" | "off",
  changes: { path: string; content: string }[],
): Promise<string | null> {
  const branch = `chore/remove-flag-${flag}`;
  if (!(await createBranch(gh, branch, base.sha))) return null;
  for (const c of changes) {
    const current = await getFile(gh, c.path, branch);
    await putFile(gh, c.path, c.content, branch, `chore(flags): remove ${flag} from ${c.path}`, current?.sha);
  }
  const { owner, repo } = github.context.repo;
  const { data } = await gh.rest.pulls.create({
    owner,
    repo,
    head: branch,
    base: base.name,
    title: `Remove stale flag ${flag}`,
    body: [
      `\`${flag}\` is ${keep} in every environment, so this PR keeps the "${keep}" code path and removes the flag checks.`,
      "",
      "Files:",
      ...changes.map((c) => `- \`${c.path}\``),
      "",
      `After merging, the flag can be deleted in Flagsmith: run \`devkit delete ${flag}\` or approve a delete plan.`,
      "",
      "<sub>Opened by Flagsmith DevKit stale-cleanup. Review the model's edits carefully.</sub>",
    ].join("\n"),
  });
  return data.html_url;
}
