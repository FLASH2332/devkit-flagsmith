import type { Command } from "commander";
import { createLlm, renderReviewMarkdown, reviewChanges, type Severity } from "@flagsmith-devkit/core";
import type { Context, GlobalOptions } from "../context.js";
import { fail, printJson } from "../output/format.js";

const RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };

/** Risk score >= 7 counts as an error, >= 4 as a warning. */
export function severityOfScore(score: number): Severity {
  return score >= 7 ? "error" : score >= 4 ? "warning" : "info";
}

/** 1 when any finding is at or above `failOn`, else 0. */
export function exitCodeFor(findings: { severity: Severity }[], failOn: Severity): number {
  return findings.some((f) => RANK[f.severity] >= RANK[failOn]) ? 1 : 0;
}

export function registerReview(program: Command, ctx: () => Context) {
  program
    .command("review")
    .description("Review local changes for unflagged risky code (rules, plus a model if configured)")
    .option("--base <ref>", "compare against this ref", "main")
    .option("--fail-on <severity>", "exit 1 at this severity or above (error|warning|info)", "error")
    .option("--no-model", "skip the model even if one is configured")
    .action(async (opts: { base: string; failOn: string; model: boolean }) => {
      if (!(opts.failOn in RANK)) fail("--fail-on must be error, warning or info.");
      const failOn = opts.failOn as Severity;
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const result = await reviewChanges(c.ws, snapshot, refs, { base: opts.base, llm: opts.model ? createLlm() : null });
      if (program.opts<GlobalOptions>().json) printJson(result);
      else process.stdout.write(renderReviewMarkdown(result));
      const severities = [
        ...result.findings.filter((f) => !f.dismissed).map((f) => ({ severity: severityOfScore(f.score) })),
        ...result.hygiene,
      ];
      process.exitCode = exitCodeFor(severities, failOn);
    });
}
