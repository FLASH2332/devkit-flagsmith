import type { Command } from "commander";
import { collisionGroups, detectCollisions, previewCombinations, type Collision } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { pc, printJson, table } from "../output/format.js";

export function describeOverlap(c: Collision): string {
  return [
    c.components.length ? `component ${c.components.join(", ")}` : "",
    c.routes.length ? `route ${c.routes.join(", ")}` : "",
    c.files.length ? c.files.join(", ") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Feature 14: overlap matrix between running experiments, plus (14c) the flag combinations users see. */
export function registerCollisions(program: Command, ctx: () => Context) {
  program
    .command("collisions")
    .description("Experiment overlap matrix (shared files, components, routes) and the flag combinations users see")
    .option("--combos", "show the combination preview for each group of overlapping experiments")
    .action(async (opts: { combos?: boolean }) => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const report = await detectCollisions(c.ws.root, c.ws.experiments, refs);
      const envs = c.envNames(snapshot);
      const groups = collisionGroups(report.collisions);
      const previews = groups.map((g) => previewCombinations(snapshot, c.ws.experiments, g, envs));
      if (c.opts.json) return printJson({ ...report, combinations: previews });

      const names = report.experiments;
      if (names.length < 2) {
        console.log(pc.gray("Fewer than two running experiments in flags.experiments.yaml."));
        return;
      }
      const label = (n: string) => `${pc.bold(n)}${report.layers[n] ? pc.gray(` [layer ${report.layers[n]}]`) : ""}`;
      const t = table(["", ...names]);
      for (const a of names) {
        t.push([
          label(a),
          ...names.map((b) => {
            if (a === b) return pc.gray("—");
            const hit = report.collisions.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
            if (!hit) return pc.green("✔");
            return hit.layer ? pc.cyan("◐ same layer") : pc.red("✖ overlap");
          }),
        ]);
      }
      console.log(t.toString());
      for (const x of report.collisions) {
        const mark = x.layer ? pc.cyan("◐") : pc.red("✖");
        const note = x.layer ? pc.gray(` (layer ${x.layer}: mutually exclusive)`) : "";
        console.log(`${mark} ${x.a} × ${x.b}: ${describeOverlap(x)}${note}`);
      }

      if (opts.combos) {
        for (const p of previews) {
          console.log(`\n${pc.bold("Combinations")} ${pc.gray(p.experiments.join(" × "))}`);
          const ct = table(["Flags on", ...p.environments.map((e) => `${e} users`)]);
          for (const row of p.rows) {
            const on = row.on.length ? row.on.join(" + ") : pc.gray("(none)");
            const risky = row.on.length > 1 && p.environments.some((e) => (row.percent[e] ?? 0) > 0);
            ct.push([
              risky ? pc.red(on) : on,
              ...p.environments.map((e) => {
                const v = row.percent[e];
                return v === null ? pc.yellow("?") : v === 0 ? pc.gray("0%") : `${v}%`;
              }),
            ]);
          }
          console.log(ct.toString());
          for (const n of p.notes) console.log(pc.gray(`  ${n}`));
        }
      } else if (previews.length) {
        console.log(pc.gray("\nRun with --combos to see which flag combinations users get in each environment."));
      }

      if (report.collisions.some((x) => !x.layer)) process.exitCode = 1;
    });
}
