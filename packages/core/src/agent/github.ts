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
  void opts;
  throw new Error("not implemented");
}

/** owner/name from a git remote URL (https or ssh), or undefined. */
export function repoFromRemote(url: string): string | undefined {
  void url;
  throw new Error("not implemented");
}
