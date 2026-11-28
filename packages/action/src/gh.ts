import { relative, resolve } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import { createClient, createFlag, fetchSnapshot, loadWorkspace, setFlagEnabled, type Workspace } from "@flagsmith-devkit/core";

export type Octokit = ReturnType<typeof github.getOctokit>;

/** Load the workspace after exporting the Flagsmith inputs to the environment (masks the admin key). */
export function loadActionWorkspace(): Workspace {
  const apiUrl = core.getInput("flagsmith-api-url");
  const adminKey = core.getInput("flagsmith-admin-key");
  if (apiUrl) process.env.FLAGSMITH_API_URL = apiUrl;
  if (adminKey) {
    core.setSecret(adminKey);
    process.env.FLAGSMITH_ADMIN_KEY = adminKey;
  }
  return loadWorkspace(resolve(core.getInput("working-directory") || "."));
}

/** Working directory relative to the repo root, forward slashes ("" for the root). */
export function workspaceDir(ws: Workspace): string {
  return relative(process.env.GITHUB_WORKSPACE ?? process.cwd(), ws.root).replace(/\\/g, "/");
}

export function octokit(): Octokit {
  const token = core.getInput("github-token");
  if (!token) throw new Error("github-token is required for this mode");
  return github.getOctokit(token);
}

export async function findComment(gh: Octokit, issueNumber: number, marker: string) {
  const { owner, repo } = github.context.repo;
  const comments = await gh.paginate(gh.rest.issues.listComments, { owner, repo, issue_number: issueNumber, per_page: 100 });
  return comments.find((c) => c.body?.includes(marker));
}

/** Create or update the comment carrying `marker` on an issue or PR. */
export async function upsertComment(gh: Octokit, issueNumber: number, marker: string, body: string): Promise<void> {
  const { owner, repo } = github.context.repo;
  const existing = await findComment(gh, issueNumber, marker);
  if (existing) await gh.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  else await gh.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
}

export async function reply(gh: Octokit, issueNumber: number, body: string): Promise<void> {
  const { owner, repo } = github.context.repo;
  await gh.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
  core.info(body);
}

/** File content and blob sha at `ref`, or null when the file doesn't exist. */
export async function getFile(gh: Octokit, path: string, ref: string): Promise<{ content: string; sha: string } | null> {
  const { owner, repo } = github.context.repo;
  try {
    const { data } = await gh.rest.repos.getContent({ owner, repo, path, ref });
    if (Array.isArray(data) || data.type !== "file") return null;
    return { content: Buffer.from(data.content, "base64").toString("utf8"), sha: data.sha };
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

/** Commit one file to `branch` through the contents API. Returns the commit URL. */
export async function putFile(gh: Octokit, path: string, content: string, branch: string, message: string, sha?: string): Promise<string | undefined> {
  const { owner, repo } = github.context.repo;
  const { data } = await gh.rest.repos.createOrUpdateFileContents({
    owner,
    repo,
    path,
    branch,
    message,
    sha,
    content: Buffer.from(content, "utf8").toString("base64"),
  });
  return data.commit.html_url;
}

export async function defaultBranch(gh: Octokit): Promise<{ name: string; sha: string }> {
  const { owner, repo } = github.context.repo;
  const { data } = await gh.rest.repos.get({ owner, repo });
  const ref = await gh.rest.git.getRef({ owner, repo, ref: `heads/${data.default_branch}` });
  return { name: data.default_branch, sha: ref.data.object.sha };
}

/** Create `branch` at `sha`. False when it already exists. */
export async function createBranch(gh: Octokit, branch: string, sha: string): Promise<boolean> {
  const { owner, repo } = github.context.repo;
  try {
    await gh.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha });
    return true;
  } catch (err) {
    if ((err as { status?: number }).status === 422) return false;
    throw err;
  }
}

/**
 * Create `name` in Flagsmith (off everywhere) and turn it on in every environment whose name starts
 * with "dev". Reuses the flag when it already exists.
 */
export async function createDevFlag(ws: Workspace, name: string, description: string): Promise<{ created: boolean; enabledIn: string[] }> {
  const client = createClient(ws);
  const projectId = ws.config.projectId;
  const before = await fetchSnapshot(client, projectId);
  if (before.flags.some((f) => f.name === name)) return { created: false, enabledIn: [] };
  await createFlag(client, projectId, name, description);
  const after = await fetchSnapshot(client, projectId);
  const flag = after.flags.find((f) => f.name === name);
  const enabledIn: string[] = [];
  for (const env of after.environments.filter((e) => /^dev/i.test(e.name))) {
    const state = flag?.states[env.name];
    if (!state) continue;
    await setFlagEnabled(client, env.apiKey, state.featureStateId, true);
    enabledIn.push(env.name);
  }
  return { created: true, enabledIn };
}

/** True when `name` satisfies the team naming rule. An invalid pattern accepts everything. */
export function matchesNamePattern(name: string, pattern: string): boolean {
  try {
    return new RegExp(pattern).test(name);
  } catch {
    return true;
  }
}
