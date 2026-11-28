import type { FlagRef } from "../scanner/scan.js";

export type Severity = "error" | "warning" | "info";

export type CheckId =
  | "missing"
  | "unused"
  | "stale"
  | "env-diff"
  | "dependency"
  | "collision"
  | "expired"
  | "ownership"
  | "experiment-edit"
  | "hygiene"
  | "risk";

/** One problem reported by any check. The CLI, Action and VS Code all render these. */
export interface Finding {
  check: CheckId;
  severity: Severity;
  flag?: string;
  message: string;
  /** For `missing`: the closest existing key ("did you mean"). */
  suggestion?: string;
  /** Code locations the finding points at (used for editor squiggles and PR annotations). */
  refs?: FlagRef[];
}

export const DAY_MS = 86_400_000;

export function ageInDays(isoDate: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(isoDate)) / DAY_MS));
}
