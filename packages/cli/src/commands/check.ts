import type { Command } from "commander";
import { runChecks, type Severity } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc, printFindings, printJson } from "../output/format.js";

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

}
