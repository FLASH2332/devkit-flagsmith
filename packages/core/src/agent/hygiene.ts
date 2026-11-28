import type { FlagSnapshot } from "../api/types.js";
import { ageInDays, type Finding } from "../analysis/types.js";
import type { Workspace } from "../config/load.js";

/** Feature 9: check flags against config `conventions` (name pattern, description, owner, max age). Check id "hygiene". */
export function hygieneReport(snapshot: FlagSnapshot, ws: Workspace, opts: { flags?: string[]; now?: Date } = {}): Finding[] {
  const c = ws.config.conventions;
  const now = opts.now ?? new Date();
  const out: Finding[] = [];
  let pattern: RegExp | undefined;
  try {
    pattern = new RegExp(c.namePattern);
  } catch {
    out.push({ check: "hygiene", severity: "warning", message: `conventions.namePattern "${c.namePattern}" is not a valid regular expression; naming was not checked.` });
  }
  for (const f of snapshot.flags) {
    if (f.archived || (opts.flags && !opts.flags.includes(f.name))) continue;
    const add = (severity: Finding["severity"], message: string) => out.push({ check: "hygiene", severity, flag: f.name, message });
    if (pattern && !pattern.test(f.name)) add("warning", `\`${f.name}\` does not match the naming convention ${c.namePattern}.`);
    if (c.requireDescription && !f.description.trim()) add("warning", `\`${f.name}\` has no description.`);
    if (c.requireOwner && f.owners.length === 0) add("warning", `\`${f.name}\` has no owner.`);
    if (c.maxAgeDays !== undefined) {
      const age = ageInDays(f.createdDate, now);
      if (age > c.maxAgeDays) add("info", `\`${f.name}\` is ${age} days old (limit ${c.maxAgeDays}); consider removing it.`);
    }
  }
  return out;
}
