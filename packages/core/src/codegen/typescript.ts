import { toConstName } from "../scanner/patterns.js";
import { HEADER, type CodegenInput, describeFlag } from "./shared.js";

/** Feature 1a/1b/8: typed flag constants, dependency map and experiment bundles for TypeScript. */
export function generateTypeScript(input: CodegenInput): string {
  const { flags, constName, deprecated, dependencies, experiments } = input;
  const out: string[] = [`// ${HEADER}`, ""];

  out.push(`export const ${constName} = {`);
  for (const f of flags) {
    const doc = describeFlag(f);
    const dep = deprecated.get(f.name);
    out.push("  /**");
    for (const line of doc) out.push(`   * ${line}`);
    if (dep) out.push(`   * @deprecated ${dep}`);
    out.push("   */");
    out.push(`  ${toConstName(f.name)}: ${JSON.stringify(f.name)},`);
  }
  out.push("} as const;", "");
  out.push(`export type FlagKey = (typeof ${constName})[keyof typeof ${constName}];`, "");

  out.push("/** Parent flags each flag requires (from flags.deps.yaml). */");
  out.push("export const FLAG_DEPENDENCIES: Partial<Record<FlagKey, readonly FlagKey[]>> = {");
  for (const [child, parents] of Object.entries(dependencies)) {
    out.push(`  ${JSON.stringify(child)}: ${JSON.stringify(parents)},`);
  }
  out.push("};", "");

  out.push("/** Running experiments and the flags they bundle (from flags.experiments.yaml). */");
  out.push("export const EXPERIMENTS = {");
  for (const e of experiments) out.push(`  ${JSON.stringify(e.name)}: ${JSON.stringify(e.flags)},`);
  out.push("} as const satisfies Record<string, readonly FlagKey[]>;", "");
  out.push("export type ExperimentName = keyof typeof EXPERIMENTS;", "");

  out.push(
    "/** A flag counts as on only if every parent it depends on is also on. */",
    "export function isEnabledWithDeps(key: FlagKey, isEnabled: (key: FlagKey) => boolean, seen: Set<FlagKey> = new Set()): boolean {",
    "  if (seen.has(key)) return false;",
    "  seen.add(key);",
    "  if (!isEnabled(key)) return false;",
    "  return (FLAG_DEPENDENCIES[key] ?? []).every((parent) => isEnabledWithDeps(parent, isEnabled, seen));",
    "}",
    "",
    "/** Read every flag of an experiment bundle at once. */",
    "export function experimentFlags<E extends ExperimentName>(name: E, isEnabled: (key: FlagKey) => boolean): Record<(typeof EXPERIMENTS)[E][number], boolean> {",
    "  return Object.fromEntries(EXPERIMENTS[name].map((k) => [k, isEnabledWithDeps(k, isEnabled)])) as Record<(typeof EXPERIMENTS)[E][number], boolean>;",
    "}",
    "",
  );
  return out.join("\n");
}
