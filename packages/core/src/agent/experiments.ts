import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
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
  const file = resolve(ws.root, ws.config.experimentResults.file);
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, "utf8")) as ExperimentResult[] | { experiments?: ExperimentResult[] };
  return Array.isArray(data) ? data : (data.experiments ?? []);
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Feature 15: winner when the top variant has winProbability >= 0.95 and there is no SRM warning. */
export function experimentReadout(r: ExperimentResult): ExperimentReadout {
  const top = [...r.variants].sort((a, b) => b.winProbability - a.winProbability)[0];
  if (!top) return { verdict: "keep_running", summary: `**${r.experiment}**: no variant data yet. Keep running.` };
  if (r.srmWarning) {
    return {
      verdict: "keep_running",
      summary: `**${r.experiment}**: sample ratio mismatch detected, so the traffic split looks wrong and the results cannot be trusted. Fix the assignment before deciding (leader: ${top.name}, ${pct(top.winProbability)}).`,
    };
  }
  if (top.winProbability >= 0.95) {
    return {
      verdict: "winner",
      winner: top.name,
      summary: `**${r.experiment}**: **${top.name}** wins on ${r.primaryMetric} with ${pct(top.winProbability)} probability (lift ${pct(top.lift)}, interval ${pct(top.ci[0])} to ${pct(top.ci[1])}). Recommend rolling it out to everyone on \`${r.flag}\`.`,
    };
  }
  // No winner: if every non-control interval is tightly around zero the variants are effectively the same.
  const others = r.variants.slice(1);
  if (others.length && others.every((v) => v.ci[0] >= -0.02 && v.ci[1] <= 0.02)) {
    return { verdict: "no_difference", summary: `**${r.experiment}**: variants are within about 2% of each other on ${r.primaryMetric}. Pick the simpler one and stop the experiment.` };
  }
  return {
    verdict: "keep_running",
    summary: `**${r.experiment}**: ${top.name} leads at ${pct(top.winProbability)} but needs 95% to call it. Keep running.`,
  };
}
