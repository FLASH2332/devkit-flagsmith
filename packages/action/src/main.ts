import { join, relative } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  collisionGroups,
  createClient,
  getSnapshot,
  gitDiff,
  previewCombinations,
  renderReviewMarkdown,
  reviewChanges,
  runChecks,
  scanWorkspace,
  type FlagRef,
  type FlagSnapshot,
  type LlmClient,
  type Severity,
  type Workspace,
} from "@flagsmith-devkit/core";
import { MARKER, renderComment } from "./comment.js";
import { decodeData, encodeData, type ReviewData } from "./data.js";
import { runFeatureIssue } from "./feature-issue.js";
import { runFlagCommand } from "./flag-command.js";
import { findComment, loadActionWorkspace, octokit, upsertComment, workspaceDir } from "./gh.js";
import { llmFromInputs } from "./llm.js";
import { runStaleCleanup } from "./stale-cleanup.js";

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const MODES = ["check", "flag-command", "feature-issue", "stale-cleanup"] as const;
type Mode = (typeof MODES)[number];

/** Risk review section for the sticky comment, with the findings embedded as devkit-data. */
async function reviewSection(
  ws: Workspace,
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  base: string,
  llm: LlmClient | null,
  dismissed: string[],
): Promise<string> {
  let diff: string | undefined;
  let note = "";
  if (llm) {
    try {
      diff = gitDiff(ws.root, base);
    } catch (err) {
      diff = "";
      note = `> Diff unavailable (${(err as Error).message.split(/\r?\n/)[0]}); the model only saw the rule findings.\n\n`;
    }
  }
  const review = await reviewChanges(ws, snapshot, refs, { base, llm, diff });
  for (const f of review.findings) if (f.suggestedFlag && dismissed.includes(f.suggestedFlag)) f.dismissed = true;
  const data: ReviewData = {
    dir: workspaceDir(ws),
    findings: review.findings.map(({ file, line, score, reasons, source, suggestedFlag, existingFlag }) => ({
      file,
      line,
      score,
      reasons,
      source,
      suggestedFlag,
      existingFlag,
    })),
    dismissed,
  };
  return `${note}${renderReviewMarkdown(review, { approveHint: true })}\n${encodeData(data)}`;
}

async function runCheck(ws: Workspace, llm: LlmClient | null): Promise<void> {
  const failOn = (core.getInput("fail-on") || "error") as Severity;
  if (!(failOn in RANK)) throw new Error(`fail-on must be error, warning or info (got ${failOn})`);

  const snapshot = await getSnapshot(ws, createClient(ws), { refresh: true });
  const refs = await scanWorkspace(ws.root, ws.config, snapshot.flags.map((f) => f.name));
  // Guard running experiments against edits: compare with the PR base (needs fetch-depth: 0).
  const baseRef = core.getInput("base-ref") || github.context.payload.pull_request?.base?.sha || undefined;
  let report;
  try {
    report = await runChecks(ws, snapshot, refs, { baseRef });
  } catch (err) {
    const reason = (err as Error).message.split(/\r?\n/)[0];
    core.warning(`Experiment guard skipped (${reason}). Use actions/checkout with fetch-depth: 0.`);
    report = await runChecks(ws, snapshot, refs);
  }

  // Inline annotations on the changed files.
  const repoRoot = process.env.GITHUB_WORKSPACE ?? process.cwd();
  for (const f of report.findings) {
    const r = f.refs?.[0];
    const props = r
      ? { title: `Flagsmith DevKit: ${f.check}`, file: relative(repoRoot, join(ws.root, r.file)).replace(/\\/g, "/"), startLine: r.line, startColumn: r.column + 1 }
      : { title: `Flagsmith DevKit: ${f.check}` };
    if (f.severity === "error") core.error(f.message, props);
    else if (f.severity === "warning") core.warning(f.message, props);
    else core.notice(f.message, props);
  }

  const passed = !report.findings.some((f) => RANK[f.severity] <= RANK[failOn]);
  const pr = github.context.payload.pull_request;
  const relDir = workspaceDir(ws);
  const linkBase = pr
    ? `${github.context.serverUrl}/${github.context.repo.owner}/${github.context.repo.repo}/blob/${pr.head.sha}${relDir ? `/${relDir}` : ""}`
    : undefined;
  const envs = ws.config.environments ?? snapshot.environments.map((e) => e.name);
  const combinations = collisionGroups(report.collisions.collisions).map((g) => previewCombinations(snapshot, ws.experiments, g, envs));

  const token = core.getInput("github-token");
  const postComment = core.getBooleanInput("comment") && !!token && !!pr;
  const gh = postComment ? github.getOctokit(token) : undefined;

  let review: string | undefined;
  if (baseRef) {
    try {
      // Keep `/flag reject` dismissals across pushes.
      const previous = gh ? decodeData<ReviewData>((await findComment(gh, pr!.number, MARKER))?.body) : null;
      review = await reviewSection(ws, snapshot, refs, baseRef, llm, previous?.dismissed ?? []);
    } catch (err) {
      core.warning(`Risk review skipped: ${(err as Error).message}`);
    }
  }
  const body = renderComment(report, { passed, failOn, linkBase, combinations, review });

  await core.summary.addRaw(body).write();
  core.setOutput("errors", report.counts.error);
  core.setOutput("warnings", report.counts.warning);
  core.setOutput("report", JSON.stringify(report.findings));

  if (gh) {
    try {
      await upsertComment(gh, pr!.number, MARKER, body);
    } catch (err) {
      core.warning(`Could not post PR comment: ${(err as Error).message}`);
    }
  } else if (!pr) core.info("Not a pull_request event; skipping PR comment.");

  if (!passed) core.setFailed(`Flagsmith DevKit found ${report.counts.error} error(s), ${report.counts.warning} warning(s).`);
}

async function run(): Promise<void> {
  const mode = (core.getInput("mode") || "check") as Mode;
  if (!MODES.includes(mode)) throw new Error(`mode must be one of ${MODES.join(", ")} (got ${mode})`);
  const ws = loadActionWorkspace();
  const llm = llmFromInputs();
  if (mode === "check") return runCheck(ws, llm);
  const gh = octokit();
  if (mode === "flag-command") return runFlagCommand(ws, gh, llm, workspaceDir(ws));
  if (mode === "feature-issue") return runFeatureIssue(ws, gh, llm);
  return runStaleCleanup(ws, gh, llm, workspaceDir(ws));
}

run().catch((err: unknown) => core.setFailed(err instanceof Error ? err.message : String(err)));
