/** Levenshtein distance (small inputs only). */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Closest known keys to a probably-mistyped key ("did you mean …"). */
export function suggestKeys(key: string, known: Iterable<string>, max = 3): string[] {
  const limit = Math.max(2, Math.floor(key.length / 3));
  return [...known]
    .map((k) => ({ k, d: editDistance(key.toLowerCase(), k.toLowerCase()) }))
    .filter(({ d }) => d <= limit)
    .sort((a, b) => a.d - b.d || a.k.localeCompare(b.k))
    .slice(0, max)
    .map(({ k }) => k);
}

/** Description `devkit init` gives the flags it creates. */
export const INIT_DESCRIPTION = "Created by devkit init";
const NEAR = 2;

export interface Typo {
  key: string;
  suggestions: string[];
  /** The mistyped key also exists in Flagsmith, because init created it. */
  exists: boolean;
}

/**
 * Keys used in code that look mistyped: missing from Flagsmith, or created by `devkit init`,
 * still off everywhere and within two edits of a flag someone else made.
 */
export function findTypos(
  flags: { name: string; description?: string | null; states: Record<string, { enabled: boolean }> }[],
  usedKeys: Iterable<string>,
): Typo[] {
  const byName = new Map(flags.map((f) => [f.name, f]));
  const fromInit = (name: string) => byName.get(name)?.description === INIT_DESCRIPTION;
  const handMade = flags.map((f) => f.name).filter((n) => !fromInit(n));
  return [...new Set(usedKeys)].flatMap((key): Typo[] => {
    const flag = byName.get(key);
    if (!flag) {
      const suggestions = suggestKeys(key, byName.keys());
      return suggestions.length ? [{ key, suggestions, exists: false }] : [];
    }
    if (!fromInit(key) || Object.values(flag.states).some((s) => s.enabled)) return [];
    const suggestions = suggestKeys(key, handMade).filter((n) => editDistance(key.toLowerCase(), n.toLowerCase()) <= NEAR);
    return suggestions.length ? [{ key, suggestions, exists: true }] : [];
  });
}
