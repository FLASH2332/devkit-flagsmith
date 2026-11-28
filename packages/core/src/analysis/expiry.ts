import type { FlagSnapshot } from "../api/types.js";
import { mergeAnnotations, type FlagAnnotation } from "../scanner/annotations.js";
import { groupByKey, type FlagRef } from "../scanner/scan.js";
import { DAY_MS, type Finding } from "./types.js";

export interface ExpiryOptions {
  /** Warn this many days before expiry. */
  warnDays: number;
  /** Warn about referenced flags with no owner (annotation or Flagsmith owner). */
  requireOwner: boolean;
  now?: Date;
}

/** Feature 11: expired / expiring flags and (optionally) flags without an owner. */
export function checkExpiry(
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  annotations: FlagAnnotation[],
  opts: ExpiryOptions,
): Finding[] {
  const findings: Finding[] = [];
  const meta = mergeAnnotations(annotations);
  const byKey = groupByKey(refs);
  const today = new Date((opts.now ?? new Date()).toISOString().slice(0, 10) + "T00:00:00Z").getTime();

  for (const [key, m] of meta) {
    if (!m.expires) continue;
    const days = Math.round((Date.parse(`${m.expires}T00:00:00Z`) - today) / DAY_MS);
    const owner = m.owners.length ? ` (owner ${m.owners.join(", ")})` : "";
    const keyRefs = byKey.get(key) ?? [];
    if (days < 0) {
      findings.push({
        check: "expired",
        severity: "error",
        flag: key,
        message: `"${key}" expired on ${m.expires}${owner}. Remove the flag or extend @expires.`,
        refs: keyRefs.length ? keyRefs : undefined,
      });
    } else if (days <= opts.warnDays) {
      findings.push({
        check: "expired",
        severity: "warning",
        flag: key,
        message: `"${key}" expires ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`} (${m.expires})${owner}.`,
        refs: keyRefs.length ? keyRefs : undefined,
      });
    }
  }

  if (opts.requireOwner) {
    const flagOwners = new Map(snapshot.flags.map((f) => [f.name, f.owners]));
    for (const [key, keyRefs] of byKey) {
      if (!flagOwners.has(key)) continue;
      if ((meta.get(key)?.owners.length ?? 0) > 0 || (flagOwners.get(key)?.length ?? 0) > 0) continue;
      findings.push({
        check: "ownership",
        severity: "warning",
        flag: key,
        message: `"${key}" has no owner. Add "// @flag-owner ${key} @someone" or set an owner in Flagsmith.`,
        refs: keyRefs,
      });
    }
  }
  return findings;
}
