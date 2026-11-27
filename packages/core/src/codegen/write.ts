import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import type { FlagRef } from "../scanner/scan.js";
import { generatePython } from "./python.js";
import { buildCodegenInput } from "./shared.js";
import { generateTypeScript } from "./typescript.js";

export interface CodegenResult {
  file: string;
  status: "written" | "unchanged" | "outdated";
}

export interface CodegenSummary {
  results: CodegenResult[];
  flagCount: number;
  deprecatedCount: number;
}

/** Generate every configured target. With `check`, report outdated files instead of writing. */
export function runCodegen(ws: Workspace, snapshot: FlagSnapshot, refs: FlagRef[], opts: { check?: boolean } = {}): CodegenSummary {
  const { codegen, stale } = ws.config;
  const input = buildCodegenInput(snapshot, refs, {
    constName: codegen.constName,
    maxAgeDays: stale.maxAgeDays,
    deps: ws.deps,
    experiments: ws.experiments,
  });
  const targets: [string, string][] = [];
  if (codegen.typescript) targets.push([codegen.typescript, generateTypeScript(input)]);
  if (codegen.python) targets.push([codegen.python, generatePython(input)]);

  const results = targets.map(([rel, content]): CodegenResult => {
    const path = join(ws.root, rel);
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current === content) return { file: rel, status: "unchanged" };
    if (opts.check) return { file: rel, status: "outdated" };
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return { file: rel, status: "written" };
  });
  return { results, flagCount: input.flags.length, deprecatedCount: input.deprecated.size };
}
