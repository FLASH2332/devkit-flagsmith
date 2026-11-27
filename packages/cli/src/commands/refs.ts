import type { Command } from "commander";
import { groupByKey } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printJson } from "../output/format.js";

/** Feature 2: every code reference, grouped by flag. */
export function registerRefs(program: Command, ctx: () => Context) {
  program
    .command("refs [key]")
    .description("List code references for every flag (or one flag)")
    .action(async (key: string | undefined) => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const filtered = key ? refs.filter((r) => r.key === key) : refs;
      if (c.opts.json) return printJson(filtered);

      const known = new Set(snapshot.flags.map((f) => f.name));
      const grouped = groupByKey(filtered);
      if (!grouped.size) {
        console.log(pc.gray(key ? `No references to ${key}.` : "No flag references found."));
        return;
      }
      for (const [k, list] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
        const tag = known.has(k) ? "" : pc.red(" (not in Flagsmith)");
        console.log(`${pc.bold(k)}${tag} ${pc.gray(`${list.length} ref${list.length === 1 ? "" : "s"}`)}`);
        for (const r of list) {
          console.log(`  ${pc.cyan(`${r.file}:${r.line}:${r.column + 1}`)}  ${pc.gray(r.snippet.slice(0, 100))}`);
        }
      }
    });
}
