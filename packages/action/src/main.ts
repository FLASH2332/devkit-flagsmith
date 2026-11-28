import { join, relative, resolve } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  collisionGroups,
  createClient,
  getSnapshot,
  loadWorkspace,
  previewCombinations,
  runChecks,
  scanWorkspace,
  type Severity,
} from "@flagsmith-devkit/core";
import { MARKER, renderComment } from "./comment.js";

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

async function upsertComment(token: string, body: string): Promise<void> {
  const pr = github.context.payload.pull_request;
  if (!pr) {
    core.info("Not a pull_request event; skipping PR comment.");
    return;
  }
  const octokit = github.getOctokit(token);
  const { owner, repo } = github.context.repo;
  const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 });
  const existing = comments.find((c) => c.body?.includes(MARKER));
  if (existing) await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  else await octokit.rest.issues.createComment({ owner, repo, issue_number: pr.number, body });
}

async function run(): Promise<void> {
  const workdir = resolve(core.getInput("working-directory") || ".");
  const failOn = (core.getInput("fail-on") || "error") as Severity;
  if (!(failOn in RANK)) throw new Error(`fail-on must be error, warning or info (got ${failOn})`);

  const apiUrl = core.getInput("flagsmith-api-url");
  const adminKey = core.getInput("flagsmith-admin-key");
  if (apiUrl) process.env.FLAGSMITH_API_URL = apiUrl;
  if (adminKey) {
    core.setSecret(adminKey);
    process.env.FLAGSMITH_ADMIN_KEY = adminKey;
  }

  const ws = loadWorkspace(workdir);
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
  const relDir = relative(repoRoot, ws.root).replace(/\\/g, "/");
  const linkBase = pr
    ? `${github.context.serverUrl}/${github.context.repo.owner}/${github.context.repo.repo}/blob/${pr.head.sha}${relDir ? `/${relDir}` : ""}`
    : undefined;
  const envs = ws.config.environments ?? snapshot.environments.map((e) => e.name);
  const combinations = collisionGroups(report.collisions.collisions).map((g) => previewCombinations(snapshot, ws.experiments, g, envs));
  const body = renderComment(report, { passed, failOn, linkBase, combinations });

  await core.summary.addRaw(body).write();
  core.setOutput("errors", report.counts.error);
  core.setOutput("warnings", report.counts.warning);
  core.setOutput("report", JSON.stringify(report.findings));

  const token = core.getInput("github-token");
  if (core.getBooleanInput("comment") && token) {
    try {
      await upsertComment(token, body);
    } catch (err) {
      core.warning(`Could not post PR comment: ${(err as Error).message}`);
    }
  }

  if (!passed) core.setFailed(`Flagsmith DevKit found ${report.counts.error} error(s), ${report.counts.warning} warning(s).`);
}

run().catch((err: unknown) => core.setFailed(err instanceof Error ? err.message : String(err)));
