import type { Command } from "commander";
import { diffEnvironments } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc, printJson, table } from "../output/format.js";

/** Feature 6: flags whose state differs between environments. */
export function registerDiff(program: Command, ctx: () => Context) {
  program
    .command("diff [envs...]")
    .description("Show flags that differ between environments (default: all)")
    .action(async (envs: string[]) => {
      const c = ctx();
      const snapshot = await c.snapshot();
      const names = envs.length ? envs : c.envNames(snapshot);
      const unknown = names.filter((n) => !snapshot.environments.some((e) => e.name === n));
      if (unknown.length) fail(`Unknown environment(s): ${unknown.join(", ")}`);

      const rows = diffEnvironments(snapshot, names);
      if (c.opts.json) return printJson(rows);
      if (!rows.length) {
        console.log(pc.green(`✔ ${names.join(", ")} are identical.`));
        return;
      }
      const paint = (v: string) => (v.startsWith("on") ? pc.green(v) : v.startsWith("off") ? pc.red(v) : pc.gray(v));
      const t = table(["Flag", ...names]);
      for (const r of rows) t.push([r.flag, ...names.map((n) => paint(r.values[n] ?? "—"))]);
      console.log(t.toString());
      console.log(pc.gray(`${rows.length} of ${snapshot.flags.length} flags differ`));
    });
}
