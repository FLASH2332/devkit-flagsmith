import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  ageInDays,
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
import {
  botLogin,
  branchCleanupNote,
  createBranch,
  defaultBranch,
  deleteBranch,
  getFile,
  isTrustedAuthor,
  putFile,
  type Octokit,
} from "./gh.js";

export const STALE_ISSUE_TITLE = "Stale feature flags";
const MAX_PRS = 3;

const unusedLine = (flags: string[]) =>
  `Not referenced in code (nothing to remove; delete them in Flagsmith): ${flags.map((f) => `\`${f}\``).join(", ")}`;

const esc = (s: string) => s.replace(/\|/g, "\\|");

/** "on"/"off" when the flag has the same state and no segment overrides in every environment, else null. */
export function uniformState(snapshot: FlagSnapshot, flag: string): "on" | "off" | null {
  const states = Object.values(snapshot.flags.find((f) => f.name === flag)?.states ?? {});
  if (!states.length || states.some((s) => s.segmentOverrides > 0)) return null;
  if (states.every((s) => s.enabled)) return "on";
  if (states.every((s) => !s.enabled)) return "off";
  return null;
}

/**
 * "unused" findings (in Flagsmith, no code references) for flags older than `maxAgeDays`. Fresh flags,
 * e.g. one just created by `/flag approve` while its PR is a draft, are left out.
 */
export function oldUnusedFlags(findings: Finding[], snapshot: FlagSnapshot, maxAgeDays: number, now?: Date): string[] {
  const created = new Map(snapshot.flags.map((f) => [f.name, f.createdDate]));
  return findings
    .filter((f) => f.check === "unused" && f.flag)
    .map((f) => f.flag!)
    .filter((name) => {
      const date = created.get(name);
      return !!date && ageInDays(date, now) >= maxAgeDays;
    });
}

/** `stale-cleanup` mode (scheduled, default branch checkout): issue without a model, removal PRs with one. */
export async function runStaleCleanup(ws: Workspace, gh: Octokit, llm: LlmClient | null, dir: string): Promise<void> {
  const snapshot = await fetchSnapshot(createClient(ws), ws.config.projectId);
  const refs = await scanWorkspace(ws.root, ws.config, snapshot.flags.map((f) => f.name));
  const maxAgeDays = ws.config.conventions.maxAgeDays ?? ws.config.stale.maxAgeDays;
  const findings = findStale(snapshot, refs, { maxAgeDays });
  const stale = findings.filter((f) => f.check === "stale" && f.flag);
  // No code references: nothing to remove from code, they can just be deleted in Flagsmith.
  const unused = oldUnusedFlags(findings, snapshot, ws.config.stale.maxAgeDays);
  core.info(`${stale.length} stale flag(s) older than ${maxAgeDays} days, ${unused.length} old flag(s) not referenced in code.`);

  if (!llm) {
    await upsertStaleIssue(gh, stale, unused, maxAgeDays);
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
    try {
      const pr = await openRemovalPr(gh, base, flag, keep, changes);
      if (pr) opened.push(`${flag}: ${pr}`);
      else failed.push(`${flag} (branch chore/remove-flag-${flag} already exists)`);
    } catch (err) {
      failed.push(`${flag} (${(err as Error).message})`);
    }
  }

  const summary = [
    "## Stale flag cleanup",
    "",
    `Opened ${opened.length} PR(s)${opened.length ? ":" : "."}`,
    ...opened.map((o) => `- ${o}`),
    ...(mixed.length ? ["", `Skipped (state differs between environments or has segment overrides): ${mixed.join(", ")}`] : []),
    ...(failed.length ? ["", "Not removed:", ...failed.map((x) => `- ${x}`)] : []),
    ...(unused.length ? ["", unusedLine(unused)] : []),
    ...(stale.length > MAX_PRS ? ["", `At most ${MAX_PRS} PRs per run; the rest wait for the next run.`] : []),
  ].join("\n");
  core.info(summary);
  await core.summary.addRaw(summary).write();
}

async function upsertStaleIssue(gh: Octokit, stale: Finding[], unused: string[], maxAgeDays: number): Promise<void> {
  const { owner, repo } = github.context.repo;
  const login = botLogin();
  const issues = await gh.paginate(gh.rest.issues.listForRepo, { owner, repo, state: "open", per_page: 100 });
  // Title alone could be forged by anyone; only update the bot's own issue.
  const existing = issues.find((i) => !i.pull_request && i.title === STALE_ISSUE_TITLE && isTrustedAuthor(i.user, login));
  if (!stale.length && !unused.length && !existing) {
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
        ...(unused.length ? ["", unusedLine(unused)] : []),
        "",
        "<sub>Updated by Flagsmith DevKit stale-cleanup</sub>",
      ].join("\n")
    : [
        "No stale flags in code right now.",
        ...(unused.length ? ["", unusedLine(unused)] : []),
        "",
        "<sub>Updated by Flagsmith DevKit stale-cleanup</sub>",
      ].join("\n");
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
  try {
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
  } catch (err) {
    const removed = await deleteBranch(gh, branch);
    throw new Error(`${(err as Error).message}; ${branchCleanupNote(branch, removed)}`);
  }
}
