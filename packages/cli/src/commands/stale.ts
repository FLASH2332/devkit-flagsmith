import type { Command } from "commander";
import { findStale } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printFindings, printJson } from "../output/format.js";

/** Feature 3: missing keys, unused flags, fully rolled-out flags. */
export function registerStale(program: Command, ctx: () => Context) {
  program
    .command("stale")
    .description("Find flags missing from Flagsmith, unused in code, or fully rolled out")
    .action(async () => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const findings = findStale(snapshot, refs, { maxAgeDays: c.ws.config.stale.maxAgeDays });
      if (c.opts.json) return printJson(findings);
      if (!findings.length) {
        console.log(pc.green("✔ No stale or missing flags."));
        return;
      }
      printFindings(findings);
      if (findings.some((f) => f.severity === "error")) process.exitCode = 1;
    });
}
