import type { Command } from "commander";
import { detectCollisions, runCodegen, syncExperiments, type SyncAction } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { onOff, pc, printJson, table } from "../output/format.js";

const describeAction = (a: SyncAction): string => {
  switch (a.kind) {
    case "create-flag":
      return `create flag ${pc.bold(a.flag!)} (off) for ${a.experiment}`;
    case "create-tag":
      return `create tag ${pc.bold(a.tag!)}`;
    case "tag-flag":
      return `tag ${pc.bold(a.flag!)} with ${a.tag}`;
    case "untag-flag":
      return `remove tag ${a.tag} from ${pc.bold(a.flag!)}`;
    case "create-segment":
      return `create layer segment ${pc.bold(a.segment!)} for ${a.experiment}`;
  }
};

/** Feature 1b: experiment bundles defined in flags.experiments.yaml. */
export function registerExperiments(program: Command, ctx: () => Context) {
  const exp = program.command("experiments").description("Experiment bundles from flags.experiments.yaml");

  exp
    .command("list", { isDefault: true })
    .description("List experiments with their flags, state per environment and files touched")
    .action(async () => {
      const c = ctx();
      const { snapshot, refs } = await c.load();
      const { footprint } = await detectCollisions(c.ws.root, c.ws.experiments, refs);
      if (c.opts.json) return printJson({ experiments: c.ws.experiments.experiments, footprint });
      const envs = c.envNames(snapshot);
      const t = table(["Experiment", "Status", "Owner", "Flags", ...envs, "Files"]);
      for (const e of c.ws.experiments.experiments) {
        const flags = e.flags.map((k) => snapshot.flags.find((f) => f.name === k));
        t.push([
          pc.bold(e.name),
          e.status === "running" ? pc.green(e.status) : pc.gray(e.status),
          e.owner ?? pc.gray("—"),
          e.flags.map((k, i) => (flags[i] ? k : pc.red(`${k} (missing)`))).join("\n"),
          ...envs.map((env) => flags.map((f) => onOff(f?.states[env]?.enabled)).join("\n")),
          (footprint[e.name] ?? []).join("\n") || pc.gray("—"),
        ]);
      }
      console.log(t.toString());
    });

  exp
    .command("sync")
    .description("Create missing experiment flags, tag flags exp:<name> in Flagsmith, regenerate types")
    .option("--dry-run", "show what would change")
    .action(async (opts: { dryRun?: boolean }) => {
      const c = ctx();
      const actions = await syncExperiments(c.client, c.ws.config.projectId, c.ws.experiments, { dryRun: opts.dryRun });
      if (c.opts.json) return printJson(actions);
      if (!actions.length) console.log(pc.green("✔ Flagsmith already matches flags.experiments.yaml"));
      for (const a of actions) console.log(`${opts.dryRun ? pc.yellow("would") : pc.green("✔")} ${describeAction(a)}`);
      if (opts.dryRun) return;
      const { snapshot, refs } = await (async () => {
        const snapshot = await c.snapshot(true);
        return { snapshot, refs: await c.refs(snapshot) };
      })();
      if (c.ws.config.codegen.typescript || c.ws.config.codegen.python) {
        const summary = runCodegen(c.ws, snapshot, refs);
        for (const r of summary.results) console.log(`${pc.green("✔")} ${r.file} ${r.status}`);
      }
    });
}
