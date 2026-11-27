import type { Command } from "commander";
import { computeHealth } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printJson, table, verdictLabel } from "../output/format.js";

/** Feature N1: per-flag health dashboard. */
export function registerHealth(program: Command, ctx: () => Context) {
  program
    .command("health")
    .description("Per-flag health: age, environments on, code refs and a verdict")
    .action(async () => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const rows = computeHealth(snapshot, refs, c.ws.config.stale.maxAgeDays);
      if (c.opts.json) return printJson(rows);

      const t = table(["Flag", "Age", "Envs on", "Code refs", "Status", "Why"]);
      for (const h of rows) {
        const envs = h.envsOn.length === 0 ? pc.gray("none") : h.envsOn.length === h.envsTotal ? "all" : h.envsOn.join(", ");
        const refsCol = h.refCount ? `${h.refCount} in ${h.fileCount} file${h.fileCount === 1 ? "" : "s"}` : pc.gray("0");
        t.push([h.flag, `${h.ageDays}d`, envs, refsCol, verdictLabel(h.verdict), pc.gray(h.reason)]);
      }
      console.log(t.toString());

      const count = (v: string) => rows.filter((r) => r.verdict === v).length;
      const review = count("stale-candidate") + count("unused");
      console.log(`${pc.green(`${count("active")} active`)} · ${pc.yellow(`${review} to review`)} · ${pc.red(`${count("dead")} dead`)}`);
      if (count("dead")) console.log(pc.gray("Delete a dead flag with: devkit delete <key>"));
    });
}
