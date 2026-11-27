import type { FlagSnapshot } from "./api/types.js";
import { detectCollisions, type CollisionReport } from "./analysis/collisions.js";
import { checkDependencies } from "./analysis/deps.js";
import { envDiffFindings } from "./analysis/env-diff.js";
import { findStale } from "./analysis/stale.js";
import type { Finding, Severity } from "./analysis/types.js";
import type { Workspace } from "./config/load.js";
import type { FlagRef } from "./scanner/scan.js";

export interface CheckReport {
  findings: Finding[];
  collisions: CollisionReport;
  counts: Record<Severity, number>;
}

/**
 * Run every check used by `devkit check`, the GitHub Action and the editor.
 * Env diff compares the last two configured environments (e.g. staging -> production).
 */
export async function runChecks(ws: Workspace, snapshot: FlagSnapshot, refs: FlagRef[]): Promise<CheckReport> {
  const envs = ws.config.environments ?? snapshot.environments.map((e) => e.name);
  const from = envs.at(-2);
  const to = envs.at(-1);

  const collisions = await detectCollisions(ws.root, ws.experiments, refs);
  const findings: Finding[] = [
    ...findStale(snapshot, refs, { maxAgeDays: ws.config.stale.maxAgeDays }),
    ...checkDependencies(snapshot, ws.deps).findings,
    ...collisions.findings,
    ...(from && to ? envDiffFindings(snapshot, from, to) : []),
  ];

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return { findings, collisions, counts };
}
