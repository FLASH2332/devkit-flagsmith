import type { ApiSegment, ApiSegmentRule } from "./types.js";

/** Percentage of a segment that is a pure PERCENTAGE_SPLIT, or null if it targets traits too. */
export function segmentPercent(segment: ApiSegment | undefined): number | null {
  if (!segment) return null;
  let percent: number | null = null;
  let other = false;
  const walk = (rule: ApiSegmentRule) => {
    for (const c of rule.conditions ?? []) {
      if (c.operator === "PERCENTAGE_SPLIT" && c.value !== null && !Number.isNaN(Number(c.value))) {
        percent = percent === null ? Number(c.value) : Math.min(percent, Number(c.value));
      } else {
        other = true;
      }
    }
    for (const r of rule.rules ?? []) walk(r);
  };
  segment.rules.forEach(walk);
  return other ? null : percent;
}

/**
 * Share of users (0-100) who get the flag on in one environment.
 * Flagsmith hashes identities the same way for every split, so a 25% split sits inside a 50% split:
 * overrides in the same direction take the largest percentage.
 */
export function computeRollout(baseEnabled: boolean, overrides: { enabled: boolean; percent: number | null }[]): number | null {
  let widest = 0;
  for (const o of overrides) {
    if (o.enabled === baseEnabled) continue;
    if (o.percent === null) return null;
    widest = Math.max(widest, o.percent);
  }
  return baseEnabled ? 100 - widest : widest;
}
