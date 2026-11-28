const DAY_MS = 86_400_000;

/**
 * Which issues to notify about. With no `seen` list yet (first check of this repo), only issues
 * opened in the last 24 hours count as new; everything else is just marked seen.
 */
export function selectNewIssues<T extends { number: number; createdAt: string }>(
  issues: T[],
  seen: number[] | undefined,
  now = Date.now(),
): { fresh: T[]; seen: number[] } {
  const known = new Set(seen ?? []);
  const fresh = issues.filter((i) => (seen ? !known.has(i.number) : now - Date.parse(i.createdAt) < DAY_MS));
  return { fresh, seen: [...new Set([...known, ...issues.map((i) => i.number)])] };
}

export const planWithAgentPrompt = (n: number, url: string): string =>
  `Use the Flagsmith DevKit tools to plan a flagged rollout for GitHub issue #${n} (${url}): read it, propose a flag with propose_create_flag, and outline the code skeleton.`;
