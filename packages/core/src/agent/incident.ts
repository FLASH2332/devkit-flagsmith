import type { FlagSnapshot } from "../api/types.js";
import type { FlagRef } from "../scanner/scan.js";

export interface IncidentSuspect {
  flag: string;
  /** Higher = more likely culprit. */
  score: number;
  reasons: string[];
}

/** Feature 7: flags most likely behind an incident: changed recently, and referenced in or near the failing files. */
export function incidentSuspects(
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  opts: { files?: string[]; sinceHours?: number; now?: Date } = {},
): IncidentSuspect[] {
  void snapshot; void refs; void opts;
  throw new Error("not implemented");
}

export interface RolloutHealth {
  on: number;
  off: number;
  /** on - off */
  delta: number;
  breached: boolean;
  raw: unknown;
}

/**
 * Feature 11: compare a metric for users with the flag on vs off.
 * The endpoint gets `?flag=<flag>&environment=<env>` and returns `{ on: { <metric>: n }, off: { <metric>: n } }`.
 * `breached` when delta > threshold.
 */
export async function rolloutHealth(opts: {
  metricUrl: string;
  flag: string;
  environment: string;
  threshold: number;
  metric?: string;
  fetchImpl?: typeof fetch;
}): Promise<RolloutHealth> {
  void opts;
  throw new Error("not implemented");
}
