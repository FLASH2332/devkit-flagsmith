import type { FlagSnapshot } from "../api/types.js";
import { groupByKey, type FlagRef } from "../scanner/scan.js";
import { suggestKeys } from "./suggest.js";
import { ageInDays, type Finding } from "./types.js";

export interface StaleOptions {
  maxAgeDays: number;
  now?: Date;
}

/**
 * Feature 3. Three categories:
 *  - missing: referenced in code but not in Flagsmith (typo or deleted flag) -> error
 *  - unused:  in Flagsmith but never referenced in code -> warning
 *  - stale:   referenced, older than maxAgeDays and identical in every env (fully on / fully off) -> info
 *             (a fully rolled-out flag is a removal candidate, not automatically safe to delete)
 */
export function findStale(snapshot: FlagSnapshot, refs: FlagRef[], opts: StaleOptions): Finding[] {
  const findings: Finding[] = [];
  const byKey = groupByKey(refs);
  const known = new Set(snapshot.flags.map((f) => f.name));

  for (const [key, keyRefs] of byKey) {
    if (known.has(key)) continue;
    const [suggestion] = suggestKeys(key, known, 1);
    findings.push({
      check: "missing",
      severity: "error",
      flag: key,
      message: suggestion
        ? `"${key}" does not exist in Flagsmith. Did you mean "${suggestion}"?`
        : `"${key}" is used in code but does not exist in Flagsmith (typo or deleted flag).`,
      suggestion,
      refs: keyRefs,
    });
  }

  for (const flag of snapshot.flags) {
    if (flag.archived) continue;
    const flagRefs = byKey.get(flag.name) ?? [];
    if (flagRefs.length === 0) {
      findings.push({
        check: "unused",
        severity: "warning",
        flag: flag.name,
        message: `"${flag.name}" exists in Flagsmith but is not referenced in code.`,
      });
      continue;
    }
    const age = ageInDays(flag.createdDate, opts.now);
    const states = Object.values(flag.states);
    if (age < opts.maxAgeDays || states.length === 0) continue;
    const allOn = states.every((s) => s.enabled);
    const allOff = states.every((s) => !s.enabled);
    if (allOn || allOff) {
      findings.push({
        check: "stale",
        severity: "info",
        flag: flag.name,
        message: `"${flag.name}" is ${age}d old and ${allOn ? "on" : "off"} in every environment. Review before removing it from code.`,
        refs: flagRefs,
      });
    }
  }
  return findings;
}
