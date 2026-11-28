import type { EnvFlagState, FlagSnapshot } from "../api/types.js";
import type { Finding } from "./types.js";

export interface EnvDiffRow {
  flag: string;
  /** env name -> "on" / "off" / "on (value)" / "—" when missing */
  values: Record<string, string>;
}

function describe(state: EnvFlagState | undefined): string {
  if (!state) return "—";
  const v = state.value === null || state.value === "" ? "" : ` (${String(state.value)})`;
  return `${state.enabled ? "on" : "off"}${v}${rolloutSuffix(state)}`;
}

/** " · 25%" for partial percentage rollouts, " · targeted" for trait-based segment overrides. */
export function rolloutSuffix(state: Pick<EnvFlagState, "segmentOverrides" | "rolloutPercent" | "enabled">): string {
  if (!state.segmentOverrides) return "";
  if (state.rolloutPercent === null) return " · targeted";
  if (state.rolloutPercent === (state.enabled ? 100 : 0)) return "";
  return ` · ${state.rolloutPercent}%`;
}

/** Feature 6. Flags whose state or value differs between the given environments (default: all). */
export function diffEnvironments(snapshot: FlagSnapshot, envs?: string[]): EnvDiffRow[] {
  const names = envs?.length ? envs : snapshot.environments.map((e) => e.name);
  const rows: EnvDiffRow[] = [];
  for (const flag of snapshot.flags) {
    const values: Record<string, string> = {};
    for (const env of names) values[env] = describe(flag.states[env]);
    if (new Set(Object.values(values)).size > 1) rows.push({ flag: flag.name, values });
  }
  return rows;
}

/** Findings for CI: flags on in `from` but off in `to` (e.g. tested in staging, forgotten in prod). */
export function envDiffFindings(snapshot: FlagSnapshot, from: string, to: string): Finding[] {
  const out: Finding[] = [];
  for (const flag of snapshot.flags) {
    const a = flag.states[from];
    const b = flag.states[to];
    if (a?.enabled && b && !b.enabled) {
      // Off by default but partly rolled out via segments, e.g. "off in production (25% rollout)".
      const partial =
        b.segmentOverrides === 0
          ? ""
          : b.rolloutPercent === null
            ? " (on for targeted segments)"
            : b.rolloutPercent > 0
              ? ` (${b.rolloutPercent}% rollout)`
              : "";
      out.push({
        check: "env-diff",
        severity: "info",
        flag: flag.name,
        message: `"${flag.name}" is on in ${from} but off in ${to}${partial}.`,
      });
    }
  }
  return out;
}
