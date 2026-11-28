import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import type { FlagRef } from "../scanner/scan.js";

export interface RiskFinding {
  /** Workspace-relative path, forward slashes. */
  file: string;
  line?: number;
  /** 0-10. >= 7 counts as error, >= 4 as warning. */
  score: number;
  reasons: string[];
  source: "rules" | "model" | "both";
  suggestedFlag?: string;
  /** An existing flag that already fits this change. */
  existingFlag?: string;
  summary?: string;
  dismissed?: boolean;
}

/**
 * Feature 1 (rules): score changed files vs `base` using config `risk.sensitivePaths`, revert/hotfix
 * commits touching the file in the last 90 days, and whether the change is already behind a flag.
 */
export function riskScan(ws: Workspace, refs: FlagRef[], opts: { base: string; snapshot: FlagSnapshot }): RiskFinding[] {
  void ws; void refs; void opts;
  throw new Error("not implemented");
}

/** Unified diff of the working tree vs the merge base with `base`. */
export function gitDiff(dir: string, base: string): string {
  void dir; void base;
  throw new Error("not implemented");
}

/** Cap a diff for the model; appends "\n[diff trimmed: N chars omitted]". */
export function trimDiff(diff: string, maxChars = 60000): string {
  void diff; void maxChars;
  throw new Error("not implemented");
}

/** snake_case flag name from a path, e.g. src/payments/charge.ts → payments_charge (payments_charge_v2 if taken). */
export function suggestFlagName(file: string, existing: string[]): string {
  void file; void existing;
  throw new Error("not implemented");
}
