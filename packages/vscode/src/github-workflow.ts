import { WORKFLOW_FILE } from "@flagsmith-devkit/core";

export interface PushTarget {
  repo: string;
  token: string;
  content: string;
}

const BRANCH = "devkit/workflow";
const TITLE = "ci: add Flagsmith DevKit workflow";

function api(target: PushTarget, fetchImpl: typeof fetch) {
  return async (method: string, path: string, body?: unknown, allow404 = false): Promise<any> => {
    const res = await fetchImpl(`https://api.github.com/repos/${target.repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${target.token}`, Accept: "application/vnd.github+json", "User-Agent": "flagsmith-devkit" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (allow404 && res.status === 404) return undefined;
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub ${method} ${path || "repository"} failed (${res.status}): ${text.slice(0, 160)}`);
    return text ? JSON.parse(text) : undefined;
  };
}

async function putWorkflow(request: ReturnType<typeof api>, target: PushTarget, branch: string): Promise<string> {
  const res = await request("PUT", `/contents/${WORKFLOW_FILE}`, {
    message: TITLE,
    branch,
    content: Buffer.from(target.content).toString("base64"),
  });
  return res.content.html_url;
}

async function defaultBranch(request: ReturnType<typeof api>): Promise<string> {
  const branch: string = (await request("GET", "")).default_branch;
  if (await request("GET", `/contents/${WORKFLOW_FILE}?ref=${encodeURIComponent(branch)}`, undefined, true)) {
    throw new Error(`${WORKFLOW_FILE} already exists on ${branch}; left unchanged.`);
  }
  return branch;
}

/** Commit the workflow straight to the default branch. Never overwrites. Returns the file URL. */
export async function commitWorkflow(target: PushTarget, fetchImpl: typeof fetch = fetch): Promise<string> {
  const request = api(target, fetchImpl);
  return putWorkflow(request, target, await defaultBranch(request));
}

/** Commit the workflow on a new branch and open a pull request. Returns its URL. */
export async function openWorkflowPullRequest(target: PushTarget, fetchImpl: typeof fetch = fetch): Promise<string> {
  const request = api(target, fetchImpl);
  const base = await defaultBranch(request);
  const head = await request("GET", `/git/ref/heads/${base}`);
  await request("POST", "/git/refs", { ref: `refs/heads/${BRANCH}`, sha: head.object.sha });
  await putWorkflow(request, target, BRANCH);
  const pr = await request("POST", "/pulls", {
    title: TITLE,
    head: BRANCH,
    base,
    body: "Adds Flagsmith DevKit checks, `/flag` commands, feature proposals and stale-flag cleanup.",
  });
  return pr.html_url;
}
