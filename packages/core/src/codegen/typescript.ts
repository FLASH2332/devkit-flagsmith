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

  const layers = new Map<string, string[]>();
  for (const e of experiments) if (e.layer) layers.set(e.layer, [...(layers.get(e.layer) ?? []), e.name]);
  out.push("/** Mutually exclusive layers: each user is in exactly one experiment per layer. */");
  out.push("export const LAYERS = {");
  for (const [layer, names] of layers) out.push(`  ${JSON.stringify(layer)}: ${JSON.stringify(names)},`);
  out.push("} as const satisfies Record<string, readonly ExperimentName[]>;", "");
  out.push(
    "/** FNV-1a: stable across runtimes, so a user always lands in the same experiment. */",
    "function hash(input: string): number {",
    "  let h = 0x811c9dc5;",
    "  for (let i = 0; i < input.length; i++) {",
    "    h ^= input.charCodeAt(i);",
    "    h = Math.imul(h, 0x01000193) >>> 0;",
    "  }",
    "  return h;",
    "}",
    "",
    "/**",
    ' * Traits to send when identifying a user with Flagsmith, e.g. { layer_checkout: "checkout_button_test" }.',
    " * Target each experiment's flags at the segment layer_<layer>__<experiment> (devkit experiments sync creates it).",
    " */",
    "export function layerTraits(identity: string): Record<string, string> {",
    "  const traits: Record<string, string> = {};",
    "  for (const [layer, names] of Object.entries(LAYERS) as [string, readonly string[]][]) {",
    "    if (names.length) traits[`layer_${layer}`] = names[hash(`${layer}:${identity}`) % names.length]!;",
    "  }",
    "  return traits;",
    "}",
    "",
  );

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
