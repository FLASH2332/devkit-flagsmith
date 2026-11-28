import type { Command } from "commander";
import { runChecks, type Severity } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc, printFindings, printJson, table } from "../output/format.js";

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Every check at once (what CI runs). */
export function registerCheck(program: Command, ctx: () => Context) {
  program
    .command("check")
    .description("Run all checks: missing/unused/stale flags, dependencies, experiment collisions, env drift")
    .option("--fail-on <severity>", "exit 1 on findings at or above: error | warning | info", "error")
    .option("--base <ref>", "git ref of the PR base (e.g. origin/main): also guard running experiments against edits")
    .action(async (opts: { failOn: string; base?: string }) => {
      if (!(opts.failOn in RANK)) fail(`--fail-on must be error, warning or info`);
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const report = await runChecks(c.ws, snapshot, refs, { baseRef: opts.base });
      if (c.opts.json) printJson(report);
      else {
        if (report.findings.length) printFindings(report.findings);
        else console.log(pc.green("✔ All checks passed."));
        const { error, warning, info } = report.counts;
        console.log(`\n${pc.red(`${error} errors`)} · ${pc.yellow(`${warning} warnings`)} · ${pc.cyan(`${info} info`)}`);
      }
      const threshold = RANK[opts.failOn as Severity];
      if (report.findings.some((f) => RANK[f.severity] <= threshold)) process.exitCode = 1;
    });

  program
    .command("collisions")
    .description("Show which running experiments touch the same files (overlap matrix)")
    .action(async () => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const { collisions } = await runChecks(c.ws, snapshot, refs);
      if (c.opts.json) return printJson(collisions);
      const names = collisions.experiments;
      if (names.length < 2) {
        console.log(pc.gray("Fewer than two running experiments in flags.experiments.yaml."));
        return;
      }
      const t = table(["", ...names]);
      for (const a of names) {
        t.push([
          pc.bold(a),
          ...names.map((b) => {
            if (a === b) return pc.gray("—");
            const hit = collisions.collisions.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
            return hit ? pc.red(`✖ ${hit.files.length} file${hit.files.length === 1 ? "" : "s"}`) : pc.green("✔");
          }),
        ]);
      }
      console.log(t.toString());
      for (const x of collisions.collisions) console.log(`${pc.red("✖")} ${x.a} × ${x.b}: ${x.files.join(", ")}`);
      if (collisions.collisions.length) process.exitCode = 1;
    });
}
