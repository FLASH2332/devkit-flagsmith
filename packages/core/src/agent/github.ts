export interface FeatureRequest {
  number: number;
  title: string;
  body: string;
  url: string;
  createdAt: string;
}

/** Feature 8: open issues with `label` via the GitHub REST API (plain fetch). */
export async function listFeatureRequests(opts: {
  repo: string;
  token?: string;
  label: string;
  fetchImpl?: typeof fetch;
}): Promise<FeatureRequest[]> {
  const f = opts.fetchImpl ?? fetch;
  const url = `https://api.github.com/repos/${opts.repo}/issues?state=open&labels=${encodeURIComponent(opts.label)}&per_page=50`;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "flagsmith-devkit" };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await f(url, { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} listing issues for ${opts.repo}: ${(await res.text()).slice(0, 200)}`);
  const issues = (await res.json()) as {
    number: number; title: string; body?: string | null; html_url: string; created_at: string; pull_request?: unknown;
  }[];
  return issues
    .filter((i) => !i.pull_request)
    .map((i) => ({ number: i.number, title: i.title, body: i.body ?? "", url: i.html_url, createdAt: i.created_at }));
}

/** owner/name from a git remote URL (https or ssh), or undefined. */
export function repoFromRemote(url: string): string | undefined {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : undefined;
}
