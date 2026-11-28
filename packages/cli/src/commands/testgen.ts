import type { Command } from "commander";
import { detectCollisions, planFlagTests, testTargets, writeFlagTests, type TestFramework } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc, printJson } from "../output/format.js";

const ICON = {
  written: pc.green("✔ wrote"),
  unchanged: pc.gray("· unchanged"),
  "kept-edited": pc.yellow("▲ kept (edited)"),
  missing: pc.red("✖ missing"),
  outdated: pc.yellow("▲ outdated"),
};

/** Generate a test file per flag / experiment covering every on/off combination users can get. */
export function registerTestgen(program: Command, ctx: () => Context) {
  program
    .command("testgen [key]")
    .description("Generate tests covering every flag combination for each code path (one flag, one experiment, or all)")
    .option("-x, --experiment <name>", "generate for an experiment (and the experiments it collides with)")
    .option("--framework <name>", "vitest | jest (default from config)")
    .option("--force", "overwrite test files you have edited")
    .option("--check", "don't write; exit 1 if a flag or experiment has no generated test or one is outdated")
    .action(async (key: string | undefined, opts: { experiment?: string; framework?: string; force?: boolean; check?: boolean }) => {
      const c = ctx();
      const framework = (opts.framework ?? c.ws.config.testgen.framework) as TestFramework;
      if (framework !== "vitest" && framework !== "jest") fail("--framework must be vitest or jest");
      const { snapshot, refs } = await c.load();
      const collisions = await detectCollisions(c.ws.root, c.ws.experiments, refs);
      const targets = testTargets(c.ws, snapshot, refs, collisions, { key, experiment: opts.experiment });
      const plans = targets.map((t) => planFlagTests(c.ws, refs, t));
      const results = writeFlagTests(c.ws.root, plans, {
        framework,
        sdkImport: c.ws.config.testgen.sdkImport,
        force: opts.force,
        check: opts.check,
      });
      if (c.opts.json) return printJson(results);

      for (const [i, r] of results.entries()) {
        const plan = plans[i]!;
        const possible = plan.combos.filter((x) => !x.impossible).length;
        const skipped = plan.combos.length - possible;
        const detail = pc.gray(
          `${possible} combination${possible === 1 ? "" : "s"}${skipped ? `, ${skipped} impossible` : ""}, ${plan.paths.length} code path${plan.paths.length === 1 ? "" : "s"}`,
        );
        console.log(`${ICON[r.status]} ${r.file} ${detail}`);
      }
      if (results.some((r) => r.status === "kept-edited") && !opts.check) {
        console.log(pc.gray("Edited files are kept. Use --force to regenerate them."));
      }
      if (opts.check && results.some((r) => r.status === "missing" || r.status === "outdated")) process.exitCode = 1;
    });
}
