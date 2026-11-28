import type { ExperimentsFile } from "../config/schema.js";
import type { FlagRef } from "../scanner/scan.js";
import type { Finding } from "./types.js";

export interface GuardInput {
  /** flags.experiments.yaml at the PR base (undefined if it didn't exist). */
  base: ExperimentsFile | undefined;
  head: ExperimentsFile;
  /** Files changed by the PR, workspace-relative. */
  changedFiles: string[];
  /** experiment -> files it touches (from collision detection at head). */
  footprint: Record<string, string[]>;
  refs: FlagRef[];
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/**
 * Feature 1b CI guard: a running experiment should not change under its users' feet.
 *  - its flag bundle changed            -> error
 *  - it disappeared without status: done -> warning
 *  - the PR edits files the experiment touches -> warning
 */
export function guardRunningExperiments(input: GuardInput): Finding[] {
  const findings: Finding[] = [];
  if (!input.base) return findings;
  const headByName = new Map(input.head.experiments.map((e) => [e.name, e]));
  const changed = new Set(input.changedFiles);

  for (const before of input.base.experiments.filter((e) => e.status === "running")) {
    const after = headByName.get(before.name);
    if (!after) {
      findings.push({
        check: "experiment-edit",
        severity: "warning",
        message: `Running experiment "${before.name}" was removed from flags.experiments.yaml. Mark it "status: done" instead so its history stays visible.`,
      });
      continue;
    }
    if (after.status !== "running") continue; // ending an experiment is fine

    if (!same(before.flags, after.flags)) {
      const added = after.flags.filter((f) => !before.flags.includes(f));
      const removed = before.flags.filter((f) => !after.flags.includes(f));
      const diff = [added.length ? `added ${added.join(", ")}` : "", removed.length ? `removed ${removed.join(", ")}` : ""]
        .filter(Boolean)
        .join("; ");
      findings.push({
        check: "experiment-edit",
        severity: "error",
        message: `Experiment "${before.name}" is running but its flag bundle changed (${diff}). That invalidates its results: end it (status: done) and start a new one.`,
      });
    }

    const touched = (input.footprint[before.name] ?? []).filter((f) => changed.has(f));
    if (touched.length) {
      findings.push({
        check: "experiment-edit",
        severity: "warning",
        message: `This PR changes ${touched.join(", ")}, used by running experiment "${before.name}"${before.owner ? ` (owner ${before.owner})` : ""}. Code changes mid-experiment can skew its results.`,
        refs: input.refs.filter((r) => touched.includes(r.file) && before.flags.includes(r.key)),
      });
    }
  }
  return findings;
}
