import fg from "fast-glob";
import type { ExperimentsFile } from "../config/schema.js";
import type { FlagRef } from "../scanner/scan.js";
import type { Finding } from "./types.js";

export interface Collision {
  a: string;
  b: string;
  files: string[];
}

export interface CollisionReport {
  /** Running experiment names, in matrix order. */
  experiments: string[];
  /** experiment -> files it touches */
  footprint: Record<string, string[]>;
  collisions: Collision[];
  findings: Finding[];
}

/**
 * Feature 14. Two running experiments collide when they touch the same file
 * (a file referencing flags from both, or an explicit `paths` entry).
 */
export async function detectCollisions(root: string, exp: ExperimentsFile, refs: FlagRef[]): Promise<CollisionReport> {
  const running = exp.experiments.filter((e) => e.status === "running");
  const footprint: Record<string, string[]> = {};

  for (const e of running) {
    const files = new Set(refs.filter((r) => e.flags.includes(r.key)).map((r) => r.file));
    if (e.paths.length) for (const f of await fg(e.paths, { cwd: root })) files.add(f);
    footprint[e.name] = [...files].sort();
  }

  const collisions: Collision[] = [];
  for (let i = 0; i < running.length; i++) {
    for (let j = i + 1; j < running.length; j++) {
      const a = running[i]!.name;
      const b = running[j]!.name;
      const bFiles = new Set(footprint[b]);
      const shared = (footprint[a] ?? []).filter((f) => bFiles.has(f));
      if (shared.length) collisions.push({ a, b, files: shared });
    }
  }

  const findings: Finding[] = collisions.map((c) => ({
    check: "collision",
    severity: "error",
    message: `Experiments "${c.a}" and "${c.b}" both touch ${c.files.join(", ")}. Results may be confounded.`,
    refs: refs.filter((r) => c.files.includes(r.file) && running.some((e) => (e.name === c.a || e.name === c.b) && e.flags.includes(r.key))),
  }));

  return { experiments: running.map((e) => e.name), footprint, collisions, findings };
}
