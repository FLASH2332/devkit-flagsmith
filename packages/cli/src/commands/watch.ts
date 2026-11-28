import type { Command } from "commander";
import { setFlagEnabled } from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, pc } from "../output/format.js";

/** Read a number from a metric endpoint: a bare number, or JSON with the named field. */
async function readMetric(url: string, field: string): Promise<number> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`metric endpoint returned ${res.status}`);
  const text = (await res.text()).trim();
  const asNumber = Number(text);
  if (!Number.isNaN(asNumber)) return asNumber;
  const value = field.split(".").reduce<any>((o, k) => o?.[k], JSON.parse(text));
  if (typeof value !== "number") throw new Error(`field "${field}" is not a number in ${text.slice(0, 80)}`);
  return value;
}

/** Feature N3 (stretch): kill switch that disables a flag when a metric crosses a threshold. */
export function registerWatch(program: Command, ctx: () => Context) {
  program
    .command("watch")
    .description("Poll a metric and disable a flag when it crosses a threshold (kill switch)")
    .requiredOption("--flag <key>", "flag to guard")
    .requiredOption("--env <name>", "environment")
    .requiredOption("--url <url>", "metric endpoint (returns a number or JSON)")
    .requiredOption("--threshold <n>", "disable when metric > n", Number)
    .option("--metric <field>", "JSON field holding the value", "value")
    .option("--interval <seconds>", "poll interval (default from config)", Number)
    .action(async (opts: { flag: string; env: string; url: string; threshold: number; metric: string; interval?: number }) => {
      const c = ctx();
      const snapshot = await c.snapshot(true);
      const flag = snapshot.flags.find((f) => f.name === opts.flag) ?? fail(`Unknown flag ${opts.flag}.`);
      const env = snapshot.environments.find((e) => e.name === opts.env) ?? fail(`Unknown environment ${opts.env}.`);
      const state = flag.states[env.name] ?? fail(`${opts.flag} has no state in ${env.name}.`);
      const interval = (opts.interval ?? c.ws.config.watch.intervalSeconds) * 1000;

      console.log(`Watching ${pc.bold(opts.metric)} for ${pc.bold(opts.flag)} in ${env.name}. Disables if > ${opts.threshold}. Ctrl+C to stop.`);
      for (;;) {
        try {
          const value = await readMetric(opts.url, opts.metric);
          const breached = value > opts.threshold;
          const stamp = new Date().toLocaleTimeString();
          console.log(`${pc.gray(stamp)} ${opts.metric}=${breached ? pc.red(String(value)) : pc.green(String(value))}`);
          if (breached) {
            await setFlagEnabled(c.client, env.apiKey, state.featureStateId, false);
            console.log(pc.red(`✖ threshold breached: ${opts.flag} disabled in ${env.name}`));
            await c.snapshot(true);
            process.exitCode = 2; // lets scripts and CI tell "tripped" apart from success
            return;
          }
        } catch (err) {
          console.log(pc.yellow(`▲ ${(err as Error).message}`));
        }
        await new Promise((r) => setTimeout(r, interval));
      }
    });
}
