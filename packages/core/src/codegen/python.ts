import { toConstName } from "../scanner/patterns.js";
import { HEADER, type CodegenInput, describeFlag } from "./shared.js";

/** Feature 1a: flag constants for Python. */
export function generatePython(input: CodegenInput): string {
  const { flags, constName, deprecated, dependencies, experiments } = input;
  const cls = constName.charAt(0) + constName.slice(1).toLowerCase();
  const out: string[] = [`# ${HEADER}`, "from typing import Final", "", "", `class ${cls}:`];
  if (flags.length === 0) out.push("    pass");
  for (const f of flags) {
    for (const line of describeFlag(f)) out.push(`    # ${line}`);
    const dep = deprecated.get(f.name);
    if (dep) out.push(`    # DEPRECATED: ${dep}`);
    out.push(`    ${toConstName(f.name)}: Final = ${JSON.stringify(f.name)}`, "");
  }
  out.push("", "FLAG_DEPENDENCIES: Final = {");
  for (const [child, parents] of Object.entries(dependencies)) out.push(`    ${JSON.stringify(child)}: ${JSON.stringify(parents)},`);
  out.push("}", "", "EXPERIMENTS: Final = {");
  for (const e of experiments) out.push(`    ${JSON.stringify(e.name)}: ${JSON.stringify(e.flags)},`);
  out.push("}", "");
  return out.join("\n");
}
