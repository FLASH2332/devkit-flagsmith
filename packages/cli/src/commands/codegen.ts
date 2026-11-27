import type { Command } from "commander";
import { runCodegen } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc } from "../output/format.js";

/** Feature 1a/1b: write typed flag constants. `--check` fails if the files are out of date (CI). */
export function registerCodegen(program: Command, ctx: () => Context) {
  program
    .command("codegen")
    .description("Generate typed flag constants (TypeScript / Python) from Flagsmith")
    .option("--check", "exit 1 if generated files are out of date instead of writing them")
    .action(async (opts: { check?: boolean }) => {
      const c = ctx();
      const { codegen } = c.ws.config;
      if (!codegen.typescript && !codegen.python) {
        fail("No codegen targets. Set codegen.typescript or codegen.python in .flagsmith-devkit.json.");
      }
      const { snapshot, refs } = await c.load();
      const summary = runCodegen(c.ws, snapshot, refs, { check: opts.check });
      const stats = pc.gray(`(${summary.flagCount} flags, ${summary.deprecatedCount} deprecated)`);
      for (const r of summary.results) {
        if (r.status === "outdated") console.log(`${pc.red("✖")} ${r.file} is out of date. Run ${pc.bold("devkit codegen")}.`);
        else if (r.status === "unchanged") console.log(`${pc.green("✔")} ${r.file} is up to date ${stats}`);
        else console.log(`${pc.green("✔")} wrote ${r.file} ${stats}`);
      }
      if (summary.results.some((r) => r.status === "outdated")) process.exitCode = 1;
    });
}
