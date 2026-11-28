import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { detectCollisions, type Collision } from "../analysis/collisions.js";
import type { Workspace } from "../config/load.js";
import { EXPERIMENTS_FILE, ExperimentsFileSchema } from "../config/schema.js";
import type { FlagRef } from "../scanner/scan.js";

export interface NewExperiment {
  name: string;
  flags: string[];
  owner?: string;
  layer?: string;
  status?: "draft" | "running";
  paths?: string[];
  components?: string[];
  routes?: string[];
}

const NAME = /^[A-Za-z0-9_-]+$/;
const KEY = /^[A-Za-z0-9_.-]+$/;
// The VS Code extension maps the JSON schema to this file name, so no $schema line is needed here.
const HEADER = "# Running experiments. DevKit warns when two of them touch the same file, component or route.\n";

export class ExperimentError extends Error {}

/** Validate and normalise a new experiment (throws ExperimentError with a readable message). */
export function normaliseExperiment(def: NewExperiment, existing: string[] = []) {
  const name = def.name?.trim();
  if (!name || !NAME.test(name)) throw new ExperimentError("Experiment name: letters, digits, _ and - only.");
  if (existing.includes(name)) throw new ExperimentError(`Experiment "${name}" already exists in ${EXPERIMENTS_FILE}.`);
  const flags = [...new Set(def.flags.map((f) => f.trim()).filter(Boolean))];
  if (!flags.length) throw new ExperimentError("An experiment needs at least one flag.");
  const bad = flags.filter((f) => !KEY.test(f));
  if (bad.length) throw new ExperimentError(`Invalid flag key(s): ${bad.join(", ")} (letters, digits, _ . - only).`);
  if (def.layer !== undefined && def.layer !== "" && !NAME.test(def.layer)) throw new ExperimentError("Layer: letters, digits, _ and - only.");
  const parsed = ExperimentsFileSchema.parse({
    experiments: [
      {
        name,
        flags,
        status: def.status ?? "running",
        ...(def.owner ? { owner: def.owner.trim() } : {}),
        ...(def.layer ? { layer: def.layer } : {}),
        ...(def.paths?.length ? { paths: def.paths } : {}),
        ...(def.components?.length ? { components: def.components } : {}),
        ...(def.routes?.length ? { routes: def.routes } : {}),
      },
    ],
  });
  return parsed.experiments[0]!;
}

/** Collisions the new experiment would have with the running ones (before writing anything). */
export async function previewNewExperiment(ws: Workspace, refs: FlagRef[], def: NewExperiment): Promise<Collision[]> {
  const exp = normaliseExperiment(def, ws.experiments.experiments.map((e) => e.name));
  if (exp.status !== "running") return [];
  const report = await detectCollisions(ws.root, { experiments: [...ws.experiments.experiments, exp] }, refs);
  return report.collisions.filter((c) => c.a === exp.name || c.b === exp.name);
}

/**
 * Append an experiment to flags.experiments.yaml, keeping comments and formatting of the rest of the file.
 * Creates the file when missing. Returns the written path.
 */
export function addExperiment(root: string, def: NewExperiment): string {
  const path = join(root, EXPERIMENTS_FILE);
  const doc: Document = parseDocument(existsSync(path) ? readFileSync(path, "utf8") : `${HEADER}experiments: []\n`);
  if (doc.errors.length) throw new ExperimentError(`Cannot parse ${EXPERIMENTS_FILE}: ${doc.errors[0]!.message}`);

  if (!isMap(doc.contents)) doc.contents = doc.createNode({ experiments: [] }) as typeof doc.contents;
  let seq = doc.get("experiments", true);
  if (!isSeq(seq)) {
    doc.set("experiments", doc.createNode([]));
    seq = doc.get("experiments", true);
  }
  const existing = ((doc.toJS() as { experiments?: { name?: string }[] }).experiments ?? []).map((e) => e.name ?? "");
  const exp = normaliseExperiment(def, existing);

  // Only write fields that carry information (defaults stay implicit, like the hand-written entries).
  const plain: Record<string, unknown> = { name: exp.name, flags: exp.flags };
  if (exp.owner) plain.owner = exp.owner;
  plain.status = exp.status;
  if (exp.layer) plain.layer = exp.layer;
  for (const k of ["paths", "components", "routes"] as const) if (exp[k].length) plain[k] = exp[k];

  const node = doc.createNode(plain);
  for (const k of ["flags", "paths", "components", "routes"]) {
    const list = node.get(k, true);
    if (isSeq(list)) list.flow = true; // [a, b] like the existing entries
  }
  if (isSeq(seq)) {
    seq.flow = false;
    seq.items.push(node);
  }
  writeFileSync(path, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
  return path;
}
