import { createInterface } from "node:readline/promises";
import type { Command } from "commander";
import { createFlag, deleteFlag, setFlagEnabled } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, onOff, pc, printJson, table } from "../output/format.js";

/** Flag management: list, create, toggle, delete. */
export function registerFlags(program: Command, ctx: () => Context) {
  program
    .command("list")
    .description("List flags and their state in every environment")
    .action(async () => {
      const c = ctx();
      const snapshot = await c.snapshot();
      if (c.opts.json) return printJson(snapshot.flags);
      const envs = c.envNames(snapshot);
      const t = table(["Flag", ...envs, "Description"]);
      for (const f of snapshot.flags) t.push([f.name, ...envs.map((e) => onOff(f.states[e]?.enabled)), pc.gray(f.description)]);
      console.log(t.toString());
    });

  program
    .command("create <key>")
    .description("Create a flag in Flagsmith (off in every environment)")
    .option("-d, --description <text>", "flag description")
    .action(async (key: string, opts: { description?: string }) => {
      const c = ctx();
      const snapshot = await c.snapshot(true);
      if (snapshot.flags.some((f) => f.name === key)) fail(`${key} already exists.`);
      const created = await createFlag(c.client, c.ws.config.projectId, key, opts.description);
      await c.snapshot(true);
      console.log(`${pc.green("✔")} created ${pc.bold(created.name)} (off everywhere). Run ${pc.bold("devkit codegen")} to update types.`);
    });

  program
    .command("toggle <key>")
    .description("Turn a flag on or off in one environment")
    .requiredOption("-e, --env <name>", "environment name")
    .option("--on", "turn on")
    .option("--off", "turn off")
    .option("-y, --yes", "skip the confirmation for production environments")
    .action(async (key: string, opts: { env: string; on?: boolean; off?: boolean; yes?: boolean }) => {
      const c = ctx();
      const snapshot = await c.snapshot(true);
      const flag = snapshot.flags.find((f) => f.name === key) ?? fail(`Unknown flag ${key}.`);
      const env = snapshot.environments.find((e) => e.name === opts.env) ?? fail(`Unknown environment ${opts.env}.`);
      const state = flag.states[env.name] ?? fail(`${key} has no state in ${env.name}.`);
      const enabled = opts.on ? true : opts.off ? false : !state.enabled;
      // Change-request approvals are not enforced by the Admin API on open-source Flagsmith (docs/RESEARCH.md),
      // so DevKit asks before touching production itself.
      if (/^prod/i.test(env.name) && !opts.yes) {
        if (!process.stdin.isTTY) fail(`Refusing to change ${env.name} without confirmation. Pass --yes.`);
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = await rl.question(`Turn ${key} ${enabled ? "ON" : "OFF"} in ${env.name}? [y/N] `);
        rl.close();
        if (!/^y(es)?$/i.test(answer.trim())) fail("Cancelled.");
      }
      await setFlagEnabled(c.client, env.apiKey, state.featureStateId, enabled);
      await c.snapshot(true);
      console.log(`${pc.green("✔")} ${pc.bold(key)} in ${env.name}: ${onOff(state.enabled)} → ${onOff(enabled)}`);
    });

  program
    .command("delete <key>")
    .description("Delete a flag from Flagsmith (refuses while code still references it)")
    .option("-f, --force", "delete even if code still references it")
    .action(async (key: string, opts: { force?: boolean }) => {
      const c = ctx();
      const snapshot = await c.snapshot(true);
      const flag = snapshot.flags.find((f) => f.name === key) ?? fail(`Unknown flag ${key}.`);
      const refs = (await c.refs(snapshot)).filter((r) => r.key === key);
      if (refs.length && !opts.force) {
        fail(`${key} is still referenced in ${refs.length} place(s), e.g. ${refs[0]!.file}:${refs[0]!.line}. Remove them first or pass --force.`);
      }
      await deleteFlag(c.client, c.ws.config.projectId, flag.id);
      await c.snapshot(true);
      console.log(`${pc.green("✔")} deleted ${pc.bold(key)}`);
    });
}
