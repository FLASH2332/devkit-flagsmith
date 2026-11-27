import type { FlagSnapshot } from "../api/types.js";
import type { DepsFile } from "../config/schema.js";
import type { Finding } from "./types.js";

export interface DepViolation {
  child: string;
  parent: string;
  environment: string;
}

/** Feature 8. A child flag may only be on where every parent it requires is on. */
export function checkDependencies(snapshot: FlagSnapshot, deps: DepsFile): { violations: DepViolation[]; findings: Finding[] } {
  const byName = new Map(snapshot.flags.map((f) => [f.name, f]));
  const violations: DepViolation[] = [];
  const findings: Finding[] = [];

  for (const rule of deps.rules) {
    const child = byName.get(rule.child);
    for (const parentName of rule.requires) {
      const parent = byName.get(parentName);
      if (!child || !parent) {
        findings.push({
          check: "dependency",
          severity: "warning",
          flag: rule.child,
          message: `flags.deps.yaml references unknown flag "${!child ? rule.child : parentName}".`,
        });
        continue;
      }
      for (const env of snapshot.environments) {
        if (child.states[env.name]?.enabled && !parent.states[env.name]?.enabled) {
          violations.push({ child: child.name, parent: parent.name, environment: env.name });
          findings.push({
            check: "dependency",
            severity: "error",
            flag: child.name,
            message: `"${child.name}" is on in ${env.name} but its parent "${parent.name}" is off.`,
          });
        }
      }
    }
  }
  return { violations, findings };
}

/** child -> parents map used by codegen. */
export function dependencyMap(deps: DepsFile): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const r of deps.rules) map[r.child] = [...new Set([...(map[r.child] ?? []), ...r.requires])];
  return map;
}
