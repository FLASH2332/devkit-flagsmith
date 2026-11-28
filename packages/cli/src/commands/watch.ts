import type { Command } from "commander";
import {
  evaluateThreshold,
  readMetric,
  setFlagEnabled,
  validateRule,
  type FlagSnapshot,
  type ThresholdDecision,
} from "@flagsmith-devkit/core";
import type { Context } from "../context.js";
import { fail, onOff, pc, printJson, table } from "../output/format.js";

interface ResolvedRule {
  flag: string;
  env: string;
  url: string;
  metric: string;
  offAbove?: number;
  onBelow?: number;
  samples: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function flagState(snapshot: FlagSnapshot, rule: ResolvedRule) {
  const flag = snapshot.flags.find((f) => f.name === rule.flag) ?? fail(`Unknown flag ${rule.flag}.`);
  const env = snapshot.environments.find((e) => e.name === rule.env) ?? fail(`Unknown environment ${rule.env}.`);
  const state = flag.states[env.name] ?? fail(`${rule.flag} has no state in ${env.name}.`);
  return { env, state };
}

/** Take `samples` readings spaced `intervalMs` apart and decide once. */
export async function sampleAndDecide(rule: ResolvedRule, enabled: boolean, intervalMs: number): Promise<{ readings: number[]; decision: ThresholdDecision }> {
  const readings: number[] = [];
  for (let i = 0; i < rule.samples; i++) {
    if (i) await sleep(intervalMs);
    readings.push(await readMetric(rule.url, rule.metric));
  }
  return { readings, decision: evaluateThreshold(readings, rule, enabled, rule.metric) };
}

/** Feature N3 + suggestions: kill switch / re-enable suggestions driven by a metric. */
export function registerWatch(program: Command, ctx: () => Context) {
  program
    .command("watch")
    .description("Watch a metric for a flag: auto-disable on breach (kill) or only suggest on/off (suggest)")
    .option("--rule <flag>", "use the watch.rules entry for this flag from .flagsmith-devkit.json")
    .option("--flag <key>", "flag to guard")
    .option("--env <name>", "environment")
    .option("--url <url>", "metric endpoint (returns a number or JSON)")
    .option("--metric <field>", "JSON field holding the value", "value")
    .option("--threshold <n>", "alias for --off-above", Number)
    .option("--off-above <n>", "turn off when the metric stays above n", Number)
    .option("--on-below <n>", "suggest turning on when the metric stays below n", Number)
    .option("--samples <n>", "consecutive readings that must agree (default 3)", Number)
    .option("--mode <mode>", "kill = disable the flag on breach; suggest = only print recommendations", "kill")
    .option("--once", "take the readings, decide once and exit (CI / cron)")
    .option("--interval <seconds>", "seconds between readings (default from config)", Number)
    .action(async (opts: {
      rule?: string; flag?: string; env?: string; url?: string; metric: string; threshold?: number; offAbove?: number;
      onBelow?: number; samples?: number; mode: string; once?: boolean; interval?: number;
    }) => {
      const c = ctx();
      if (opts.mode !== "kill" && opts.mode !== "suggest") fail("--mode must be kill or suggest");
      const fromConfig = opts.rule ? c.ws.config.watch.rules.find((r) => r.flag === opts.rule) : undefined;
      if (opts.rule && !fromConfig) fail(`No watch.rules entry for ${opts.rule} in .flagsmith-devkit.json.`);
      const rule: ResolvedRule = {
        flag: opts.flag ?? fromConfig?.flag ?? fail("--flag (or --rule) is required"),
        env: opts.env ?? fromConfig?.env ?? fail("--env (or --rule) is required"),
        url: opts.url ?? fromConfig?.url ?? fail("--url (or --rule) is required"),
        metric: opts.metric !== "value" ? opts.metric : (fromConfig?.metric ?? "value"),
        offAbove: opts.offAbove ?? opts.threshold ?? fromConfig?.offAbove,
        onBelow: opts.onBelow ?? fromConfig?.onBelow,
        samples: opts.samples ?? fromConfig?.samples ?? 3,
      };
      const invalid = validateRule(rule);
      if (invalid) fail(invalid);

      const snapshot = await c.snapshot(true);
      const { env, state } = flagState(snapshot, rule);
      let enabled = state.enabled;
      const interval = (opts.interval ?? c.ws.config.watch.intervalSeconds) * 1000;
      const limits = [rule.offAbove !== undefined ? `off above ${rule.offAbove}` : "", rule.onBelow !== undefined ? `on below ${rule.onBelow}` : ""]
        .filter(Boolean)
        .join(", ");

      if (opts.once) {
        const { readings, decision } = await sampleAndDecide(rule, enabled, interval);
        if (c.opts.json) return printJson({ ...rule, enabled, readings, ...decision });
        console.log(`${pc.bold(rule.flag)} in ${env.name} (${onOff(enabled)}): ${describe(decision)}`);
        if (decision.action === "disable" && opts.mode === "kill") {
          await setFlagEnabled(c.client, env.apiKey, state.featureStateId, false);
          await c.snapshot(true);
          console.log(pc.red(`✖ ${rule.flag} disabled in ${env.name}`));
          process.exitCode = 2;
        }
        return;
      }

      console.log(`Watching ${pc.bold(rule.metric)} for ${pc.bold(rule.flag)} in ${env.name} [${opts.mode}] — ${limits}, ${rule.samples} reading(s). Ctrl+C to stop.`);
      const readings: number[] = [];
      let lastSuggestion = "";
      for (;;) {
        try {
          const value = await readMetric(rule.url, rule.metric);
          readings.push(value);
          if (readings.length > rule.samples) readings.shift();
          const decision = evaluateThreshold(readings, rule, enabled, rule.metric);
          console.log(`${pc.gray(new Date().toLocaleTimeString())} ${rule.metric}=${value}  ${pc.gray(decision.reason)}`);
          if (decision.action === "disable" && opts.mode === "kill") {
            await setFlagEnabled(c.client, env.apiKey, state.featureStateId, false);
            await c.snapshot(true);
            console.log(pc.red(`✖ threshold breached: ${rule.flag} disabled in ${env.name}`));
            process.exitCode = 2; // lets scripts and CI tell "tripped" apart from success
            return;
          }
          if (decision.action !== "none" && decision.reason !== lastSuggestion) {
            console.log(describe(decision));
            lastSuggestion = decision.reason;
          }
        } catch (err) {
          console.log(pc.yellow(`▲ ${(err as Error).message}`));
        }
        await sleep(interval);
      }
    });

  program
    .command("suggest")
    .description("Check every watch.rules metric once and suggest turning flags on or off (never changes Flagsmith)")
    .option("--interval <seconds>", "seconds between readings of the same metric", Number, 1)
    .action(async (opts: { interval: number }) => {
      const c = ctx();
      const rules = c.ws.config.watch.rules;
      if (!rules.length) fail('No watch.rules in .flagsmith-devkit.json. Add e.g. { "flag": "x", "env": "production", "url": "...", "offAbove": 5, "onBelow": 1 }.');
      const snapshot = await c.snapshot(true);
      const rows = await Promise.all(
        rules.map(async (rule) => {
          const invalid = validateRule(rule);
          const { state } = flagState(snapshot, rule);
          if (invalid) return { rule, enabled: state.enabled, readings: [] as number[], decision: { action: "none" as const, reason: `invalid rule: ${invalid}` } };
          try {
            return { rule, enabled: state.enabled, ...(await sampleAndDecide(rule, state.enabled, opts.interval * 1000)) };
          } catch (err) {
            return { rule, enabled: state.enabled, readings: [] as number[], decision: { action: "none" as const, reason: `metric unavailable: ${(err as Error).message}` } };
          }
        }),
      );
      if (c.opts.json) return printJson(rows.map((r) => ({ flag: r.rule.flag, env: r.rule.env, enabled: r.enabled, readings: r.readings, ...r.decision })));
      const t = table(["Flag", "Env", "Now", "Readings", "Suggestion", "Why"]);
      for (const r of rows) {
        t.push([r.rule.flag, r.rule.env, onOff(r.enabled), r.readings.join(", ") || pc.gray("—"), label(r.decision), pc.gray(r.decision.reason)]);
      }
      console.log(t.toString());
      const n = rows.filter((r) => r.decision.action !== "none").length;
      console.log(n ? pc.yellow(`${n} suggestion(s). Apply with: devkit toggle <flag> -e <env> --on|--off`) : pc.green("✔ No changes suggested."));
    });
}

function label(d: ThresholdDecision): string {
  return d.action === "disable" ? pc.red("turn OFF") : d.action === "enable" ? pc.green("turn ON") : pc.gray("keep");
}

function describe(d: ThresholdDecision): string {
  return d.action === "none" ? pc.gray(`keep: ${d.reason}`) : `${label(d)}: ${d.reason}`;
}
