import type { Workspace } from "../config/load.js";

export interface ExperimentVariant {
  name: string;
  users: number;
  conversions: number;
  /** 0-1 chance this variant is best. */
  winProbability: number;
  /** Relative lift vs control, e.g. 0.12 = +12%. */
  lift: number;
  /** Credible interval of the lift. */
  ci: [number, number];
}

export interface ExperimentResult {
  experiment: string;
  flag: string;
  primaryMetric: string;
  variants: ExperimentVariant[];
  /** Sample ratio mismatch: traffic split looks wrong, results not trustworthy. */
  srmWarning: boolean;
  updatedAt: string;
}

export interface ExperimentReadout {
  verdict: "winner" | "keep_running" | "no_difference";
  winner?: string;
  /** Plain-language verdict with recommendation (markdown). */
  summary: string;
}

/** Results from config `experimentResults.file` (simulated source); [] when the file is missing. */
export function readExperimentResults(ws: Workspace): ExperimentResult[] {
  void ws;
  throw new Error("not implemented");
}

/** Feature 15: winner when the top variant has winProbability >= 0.95 and there is no SRM warning. */
export function experimentReadout(r: ExperimentResult): ExperimentReadout {
  void r;
  throw new Error("not implemented");
}
