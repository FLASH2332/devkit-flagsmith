import type { FlagSnapshot } from "./api/types.js";
import { detectCollisions, type CollisionReport } from "./analysis/collisions.js";
import { checkDependencies } from "./analysis/deps.js";
import { envDiffFindings } from "./analysis/env-diff.js";
import { checkExpiry } from "./analysis/expiry.js";
import { scanAnnotations } from "./scanner/annotations.js";
import { findStale } from "./analysis/stale.js";
import type { Finding, Severity } from "./analysis/types.js";
import { guardRunningExperiments } from "./analysis/experiment-guard.js";
import { parseExperiments, type Workspace } from "./config/load.js";
import { EXPERIMENTS_FILE } from "./config/schema.js";
import { gitChangedFiles, gitFileAtBase } from "./git/git.js";
import type { FlagRef } from "./scanner/scan.js";

export interface CheckReport {
  /** Set when the experiment guard ran against a base ref. */
  baseRef?: string;
  findings: Finding[];
  collisions: CollisionReport;
  counts: Record<Severity, number>;
}

/**
 * Run every check used by `devkit check`, the GitHub Action and the editor.
 * Env diff compares the last two configured environments (e.g. staging -> production).
 */
export interface CheckOptions {
  /** Git ref of the PR base (e.g. origin/main). Enables the running-experiment guard. */
  baseRef?: string;
}

export async function runChecks(ws: Workspace, snapshot: FlagSnapshot, refs: FlagRef[], opts: CheckOptions = {}): Promise<CheckReport> {
  const envs = ws.config.environments ?? snapshot.environments.map((e) => e.name);
  const from = envs.at(-2);
  const to = envs.at(-1);

  const [collisions, annotations] = await Promise.all([
    detectCollisions(ws.root, ws.experiments, refs),
    scanAnnotations(ws.root, ws.config, refs),
  ]);
  const findings: Finding[] = [
    ...findStale(snapshot, refs, { maxAgeDays: ws.config.stale.maxAgeDays }),
    ...checkDependencies(snapshot, ws.deps).findings,
    ...collisions.findings,
    ...checkExpiry(snapshot, refs, annotations, {
      warnDays: ws.config.expiry.warnDays,
      requireOwner: ws.config.ownership.required,
    }),
    ...(from && to ? envDiffFindings(snapshot, from, to) : []),
  ];

  if (opts.baseRef) {
    const baseText = gitFileAtBase(ws.root, opts.baseRef, EXPERIMENTS_FILE);
    findings.push(
      ...guardRunningExperiments({
        base: baseText === undefined ? undefined : parseExperiments(baseText),
        head: ws.experiments,
        changedFiles: gitChangedFiles(ws.root, opts.baseRef),
        footprint: collisions.footprint,
        refs,
      }),
    );
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return { findings, collisions, counts, baseRef: opts.baseRef };
}
