import type { FlagSnapshot } from "../api/types.js";
import type { FlagRef } from "../scanner/scan.js";
import type { PlanAction } from "./types.js";

const onOff = (b: boolean) => (b ? "**on**" : "**off**");
const show = (v: unknown) => (v === null || v === undefined ? "_empty_" : `\`${String(v)}\``);

function refsLine(refs: FlagRef[], flag: string): string {
  const mine = refs.filter((r) => r.key === flag);
  if (!mine.length) return "  - Code references: none";
  const files = [...new Set(mine.map((r) => r.file))];
  const listed = files.slice(0, 5).map((f) => `\`${f}\``).join(", ");
  return `  - Code references: ${mine.length} in ${files.length} file(s): ${listed}${files.length > 5 ? ", …" : ""}`;
}

/** One markdown bullet per action, with the current state next to the new one. */
export function renderPlanPreview(snapshot: FlagSnapshot, refs: FlagRef[], actions: PlanAction[]): string {
  const lines: string[] = [];
  for (const a of actions) {
    const flag = snapshot.flags.find((f) => f.name === a.flag);
    switch (a.type) {
      case "create_flag": {
        const envs = snapshot.environments.map((e) => e.name);
        const on = a.enableIn ?? [];
        lines.push(`- Create flag \`${a.flag}\`${a.description ? `: ${a.description}` : ""}`);
        lines.push(`  - On in: ${on.length ? on.join(", ") : "none"}; off in: ${envs.filter((e) => !on.includes(e)).join(", ") || "none"}`);
        break;
      }
      case "toggle": {
        const cur = flag?.states[a.environment];
        const rollout = cur?.rolloutPercent;
        lines.push(`- Turn \`${a.flag}\` ${onOff(a.enabled)} in **${a.environment}** (now ${cur ? onOff(cur.enabled) : "unknown"})`);
        if (cur?.segmentOverrides) lines.push(`  - ${cur.segmentOverrides} segment override(s) still apply: ${cur.segments.join(", ")}`);
        const who = a.enabled ? "everyone without a segment or identity override" : "everyone currently getting the flag from the environment default";
        const now = rollout !== null && rollout !== undefined ? ` (currently ${rollout}% on)` : "";
        lines.push(`  - Affects: ${who}${now}`);
        lines.push(refsLine(refs, a.flag));
        break;
      }
      case "set_value": {
        const cur = flag?.states[a.environment];
        lines.push(`- Set \`${a.flag}\` value in **${a.environment}** to ${show(a.value)} (now ${show(cur?.value)})`);
        lines.push(refsLine(refs, a.flag));
        break;
      }
      case "segment_override": {
        const withValue = a.value !== undefined ? ` with value ${show(a.value)}` : "";
        lines.push(`- In **${a.environment}**, turn \`${a.flag}\` ${onOff(a.enabled)} for segment **${a.segment}**${withValue}`);
        lines.push(`  - Affects: identities matching segment ${a.segment}; everyone else keeps the environment default`);
        lines.push(refsLine(refs, a.flag));
        break;
      }
      case "delete_flag": {
        const on = flag ? Object.entries(flag.states).filter(([, s]) => s.enabled).map(([e]) => e) : [];
        lines.push(`- **Delete** flag \`${a.flag}\` from every environment (on in: ${on.length ? on.join(", ") : "none"})`);
        lines.push(refsLine(refs, a.flag));
        break;
      }
      case "update_flag": {
        lines.push(`- Update \`${a.flag}\` description to "${a.description ?? ""}" (now "${flag?.description ?? ""}")`);
        break;
      }
    }
  }
  return lines.join("\n");
}
