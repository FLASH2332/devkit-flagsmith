import type { FlagSnapshot } from "../api/types.js";
import { groupByKey, type FlagRef } from "../scanner/scan.js";
import { ageInDays } from "./types.js";

export type HealthVerdict = "active" | "stale-candidate" | "unused" | "dead";

export interface FlagHealth {
  flag: string;
  ageDays: number;
  lastModified: string | null;
  envsOn: string[];
  envsTotal: number;
  refCount: number;
  fileCount: number;
  verdict: HealthVerdict;
  reason: string;
}

/** Feature N1. Per-flag health: age, env states, code usage and a verdict. */
export function computeHealth(snapshot: FlagSnapshot, refs: FlagRef[], maxAgeDays: number, now = new Date()): FlagHealth[] {
  const byKey = groupByKey(refs);
  return snapshot.flags
    .filter((f) => !f.archived)
    .map((flag): FlagHealth => {
      const flagRefs = byKey.get(flag.name) ?? [];
      const states = Object.entries(flag.states);
      const envsOn = states.filter(([, s]) => s.enabled).map(([env]) => env);
      const updated = states.map(([, s]) => s.updatedAt).filter((d): d is string => !!d).sort();
      const ageDays = ageInDays(flag.createdDate, now);
      const fileCount = new Set(flagRefs.map((r) => r.file)).size;

      let verdict: HealthVerdict = "active";
      let reason = "in use";
      if (flagRefs.length === 0 && envsOn.length === 0) {
        verdict = "dead";
        reason = "no code refs, off everywhere: delete";
      } else if (flagRefs.length === 0) {
        verdict = "unused";
        reason = "no code refs: remove from Flagsmith or wire it up";
      } else if (ageDays >= maxAgeDays) {
        verdict = "stale-candidate";
        reason =
          envsOn.length === states.length
            ? "fully rolled out: remove the check from code"
            : `older than ${maxAgeDays}d: finish rollout or remove`;
      }

      return {
        flag: flag.name,
        ageDays,
        lastModified: updated.at(-1) ?? null,
        envsOn,
        envsTotal: states.length,
        refCount: flagRefs.length,
        fileCount,
        verdict,
        reason,
      };
    })
    .sort((a, b) => b.ageDays - a.ageDays);
}
