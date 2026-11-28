import type { Command } from "commander";
import { createInterface } from "node:readline/promises";
import {
  addExperiment,
  detectCollisions,
  ExperimentError,
  loadWorkspace,
  normaliseExperiment,
  previewNewExperiment,
  runCodegen,
  syncExperiments,
  type NewExperiment,
  type SyncAction,
} from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, onOff, pc, printJson, table } from "../output/format.js";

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

const list = (v?: string) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);

/** Feature 1b: experiment bundles defined in flags.experiments.yaml. */
export function registerExperiments(program: Command, ctx: () => Context) {
  const exp = program.command("experiments").description("Experiment bundles from flags.experiments.yaml");

  exp
    .command("create [name]")
    .description("Start a new experiment: add it to flags.experiments.yaml, create its flags in Flagsmith, regenerate types")
    .option("-f, --flags <keys>", "comma-separated flag keys (new keys are created, off)")
    .option("-o, --owner <owner>", "owner, e.g. @alice")
    .option("-l, --layer <layer>", "mutually exclusive layer to put it in")
    .option("--paths <globs>", "comma-separated extra paths it touches")
    .option("--components <names>", "comma-separated components it touches")
    .option("--routes <routes>", "comma-separated routes it touches, e.g. /checkout")
    .option("--status <status>", "running | draft", "running")
    .option("-y, --yes", "don't ask for confirmation")
    .action(async (nameArg: string | undefined, opts: {
      flags?: string; owner?: string; layer?: string; paths?: string; components?: string; routes?: string; status: string; yes?: boolean;
    }) => {
      const c = ctx();
      if (opts.status !== "running" && opts.status !== "draft") fail("--status must be running or draft");
      const interactive = Boolean(process.stdin.isTTY) && !opts.yes;
      const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
      const ask = async (q: string, def = "") => (rl ? (await rl.question(def ? `${q} ${pc.gray(`(${def})`)} ` : `${q} `)).trim() || def : def);
      try {
        const { snapshot, refs } = await c.load();
        const known = snapshot.flags.map((f) => f.name);
        const def: NewExperiment = {
          name: nameArg ?? (await ask("Experiment name:")),
          flags: list(opts.flags) ?? [],
          owner: opts.owner,
          layer: opts.layer,
          status: opts.status as "running" | "draft",
          paths: list(opts.paths),
          components: list(opts.components),
          routes: list(opts.routes),
        };
        if (!def.flags.length) {
          if (!rl) fail("--flags is required (or run in a terminal to be prompted).");
          console.log(pc.gray(`Existing flags: ${known.join(", ")}`));
          def.flags = list(await ask("Flags (comma-separated; new keys are created off):")) ?? [];
        }
        if (rl && !opts.owner) def.owner = (await ask("Owner (e.g. @alice):")) || undefined;
        normaliseExperiment(def, c.ws.experiments.experiments.map((e) => e.name)); // fail fast on bad input

        const collisions = await previewNewExperiment(c.ws, refs, def);
        const blocking = collisions.filter((x) => !x.layer);
        for (const x of collisions) {
          const other = x.a === def.name ? x.b : x.a;
          const where = [...x.components.map((n) => `<${n}>`), ...x.routes, ...x.files].join(", ");
          console.log(`${x.layer ? pc.cyan("◐") : pc.red("✖")} overlaps ${pc.bold(other)} on ${where}${x.layer ? pc.gray(` (same layer ${x.layer})`) : ""}`);
        }
        if (blocking.length && !def.layer && rl) {
          const otherLayer = c.ws.experiments.experiments.find((e) => blocking.some((x) => x.a === e.name || x.b === e.name))?.layer;
          def.layer = (await ask("Put it in a layer so no user gets both? Layer name, or blank to skip:", otherLayer ?? "")) || undefined;
        }

        const newFlags = def.flags.filter((f) => !known.includes(f));
        console.log(
          `
${pc.bold(def.name)}: flags ${def.flags.join(", ")}${newFlags.length ? pc.gray(` (new: ${newFlags.join(", ")})`) : ""}` +
            `${def.owner ? `, owner ${def.owner}` : ""}${def.layer ? `, layer ${def.layer}` : ""}, ${def.status}`,
        );
        if (rl && !/^y(es)?$/i.test(await ask("Create it? [y/N]"))) fail("Cancelled.");

        const file = addExperiment(c.ws.root, def);
        console.log(`${pc.green("✔")} added to ${file}`);
        const ws = loadWorkspace(c.ws.root); // re-read the YAML we just wrote
        for (const a of await syncExperiments(c.client, ws.config.projectId, ws.experiments)) console.log(`${pc.green("✔")} ${describeAction(a)}`);
        const fresh = await c.snapshot(true);
        if (ws.config.codegen.typescript || ws.config.codegen.python) {
          for (const r of runCodegen(ws, fresh, await c.refs(fresh)).results) console.log(`${pc.green("✔")} ${r.file} ${r.status}`);
        }
        if (blocking.length && !def.layer) console.log(pc.yellow("▲ It collides with a running experiment. `devkit collisions --combos` shows what users see."));
      } catch (err) {
        if (err instanceof ExperimentError) fail(err.message);
        throw err;
      } finally {
        rl?.close();
      }
    });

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
