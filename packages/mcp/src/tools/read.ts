import { execFileSync } from "node:child_process";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  computeHealth,
  diffEnvironments,
  experimentReadout,
  explainFlagForIdentity,
  findStale,
  getPlan,
  hygieneReport,
  incidentSuspects,
  listFeatureRequests,
  listPlans,
  readExperimentResults,
  renderReviewMarkdown,
  repoFromRemote,
  reviewChanges,
  rolloutHealth,
  rolloutSuffix,
  whatsLive,
  type EnvFlagState,
  type Finding,
  type Plan,
} from "@flagsmith-devkit/core";
import { checkEnv, fail, fenceUntrusted, findFlag, safe, show, table, text, type ToolContext } from "../context.js";

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const RO = "Read-only: changes nothing.";

function state(s: EnvFlagState | undefined): string {
  if (!s) return "—";
  const v = show(s.value);
  return `${s.enabled ? "on" : "off"}${v ? ` (${v})` : ""}${rolloutSuffix(s)}`;
}

function findingsList(findings: Finding[], empty: string): string {
  if (!findings.length) return empty;
  return findings.map((f) => `- ${f.severity} [${f.check}]${f.flag ? ` \`${f.flag}\`` : ""}: ${f.message}`).join("\n");
}

export function renderPlan(p: Plan): string {
  const lines = [
    `## Plan ${p.id}: ${p.title}`,
    "",
    `**Status:** ${p.status}`,
    `**Reason:** ${p.reason}`,
    `**Source:** ${p.source} · created ${p.createdAt}${p.decidedAt ? ` · decided ${p.decidedAt}` : ""}`,
    "",
    p.preview,
  ];
  if (p.evidence) lines.push("", "### Evidence", "", p.evidence);
  if (p.results?.length) lines.push("", "### Results", "", ...p.results.map((r) => `- ${r.ok ? "ok" : "FAILED"} #${r.action + 1}: ${r.message}`));
  if (p.error) lines.push("", `**Error:** ${p.error}`);
  return lines.join("\n");
}

const MAX_ROWS = 200;
/** First MAX_ROWS rows plus a "… N more" line when capped (keeps tool output small). */
function capped(head: string[], rows: string[][]): string {
  const more = rows.length - MAX_ROWS;
  return table(head, rows.slice(0, MAX_ROWS)) + (more > 0 ? `\n\n… ${more} more` : "");
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function githubToken(cwd: string): string | undefined {
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (env) return env;
  try {
    return execFileSync("gh", ["auth", "token"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function githubRepo(ctx: ToolContext): string {
  if (ctx.ws.config.github.repo) return ctx.ws.config.github.repo;
  let remote = "";
  try {
    remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: ctx.ws.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    /* no git or no origin */
  }
  const repo = repoFromRemote(remote);
  if (!repo) throw new Error("No GitHub repo: set github.repo in .flagsmith-devkit.json or add a github.com origin remote.");
  return repo;
}

export function registerReadTools(server: McpServer, ctx: ToolContext): void {
  const { ws } = ctx;

  server.registerTool(
    "list_flags",
    {
      title: "List flags",
      description: `All Flagsmith flags with their state in every environment. ${RO}`,
      inputSchema: { refresh: z.boolean().optional().describe("Ignore the cache and fetch fresh data") },
      annotations: READ,
    },
    safe(async ({ refresh }) => {
      const snap = await ctx.snapshot(refresh);
      const envs = snap.environments.map((e) => e.name);
      const flags = snap.flags.filter((f) => !f.archived);
      if (!flags.length) return text("No flags in this project.");
      return text(capped(["Flag", ...envs, "Description"], flags.map((f) => [`\`${f.name}\``, ...envs.map((e) => state(f.states[e])), clip(f.description, 80)])));
    }),
  );

  server.registerTool(
    "get_flag",
    {
      title: "Get flag",
      description: `One flag in detail: per-environment state, value, rollout %, segments, code references, health verdict and last change. ${RO}`,
      inputSchema: { flag: z.string() },
      annotations: READ,
    },
    safe(async ({ flag: name }) => {
      const snap = await ctx.snapshot();
      const flag = findFlag(snap, name);
      const refs = (await ctx.refs(snap)).filter((r) => r.key === flag.name);
      const health = computeHealth(snap, refs, ws.config.stale.maxAgeDays, ctx.now()).find((h) => h.flag === flag.name);
      const rows = snap.environments.map((e) => {
        const s = flag.states[e.name];
        return [
          e.name,
          s ? (s.enabled ? "on" : "off") : "—",
          show(s?.value),
          s?.rolloutPercent === null ? "targeted" : s ? `${s.rolloutPercent}%` : "",
          s?.segments.join(", ") ?? "",
        ];
      });
      const lines = [`## \`${flag.name}\``, ""];
      if (flag.description) lines.push(flag.description, "");
      lines.push(`Owners: ${flag.owners.join(", ") || "none"} · created ${flag.createdDate.slice(0, 10)}${flag.archived ? " · archived" : ""}`, "");
      lines.push(table(["Environment", "State", "Value", "Rollout", "Segments"], rows), "");
      if (health) lines.push(`Health: **${health.verdict}**: ${health.reason}`);
      lines.push(
        flag.lastChange
          ? `Last change: ${flag.lastChange.at}${flag.lastChange.by ? ` by ${flag.lastChange.by}` : ""}${flag.lastChange.environment ? ` in ${flag.lastChange.environment}` : ""}`
          : "Last change: not in the audit log",
        "",
        `Code references (${refs.length}):`,
      );
      lines.push(...refs.slice(0, 20).map((r) => `- ${r.file}:${r.line}${r.component ? ` (${r.component})` : ""}`));
      if (refs.length > 20) lines.push(`- … ${refs.length - 20} more (find_references)`);
      return text(lines.join("\n"));
    }),
  );

  server.registerTool(
    "find_references",
    {
      title: "Find references",
      description: `Where a flag is used in the code (file:line and source line). Omit flag to list every reference. ${RO}`,
      inputSchema: { flag: z.string().optional() },
      annotations: READ,
    },
    safe(async ({ flag }) => {
      const snap = await ctx.snapshot();
      const refs = (await ctx.refs(snap)).filter((r) => !flag || r.key === flag);
      if (!refs.length) return text(flag ? `No code references to \`${flag}\`.` : "No flag references found.");
      return text(capped(["Flag", "Location", "Code"], refs.map((r) => [`\`${r.key}\``, `${r.file}:${r.line}`, r.snippet])));
    }),
  );

  server.registerTool(
    "stale_report",
    {
      title: "Stale flags",
      description: `Flags missing from Flagsmith, unused in code, or stale (old and identical everywhere). ${RO}`,
      inputSchema: {},
      annotations: READ,
    },
    safe(async () => {
      const snap = await ctx.snapshot();
      const findings = findStale(snap, await ctx.refs(snap), { maxAgeDays: ws.config.stale.maxAgeDays, now: ctx.now() });
      return text(findingsList(findings, "No stale, unused or missing flags."));
    }),
  );

  server.registerTool(
    "env_diff",
    {
      title: "Environment diff",
      description: `Flags whose state or value differs between environments (default: all). ${RO}`,
      inputSchema: { environments: z.array(z.string()).optional() },
      annotations: READ,
    },
    safe(async ({ environments }) => {
      const snap = await ctx.snapshot();
      environments?.forEach((e) => checkEnv(snap, e));
      const envs = environments?.length ? environments : snap.environments.map((e) => e.name);
      const rows = diffEnvironments(snap, envs);
      if (!rows.length) return text(`All flags match across ${envs.join(", ")}.`);
      return text(table(["Flag", ...envs], rows.map((r) => [`\`${r.flag}\``, ...envs.map((e) => r.values[e] ?? "—")])));
    }),
  );

  server.registerTool(
    "explain_flag_for_identity",
    {
      title: "Explain flag for identity",
      description: `Why an identity gets a flag's value (identity override, segment rule, % bucket, or default) and what would change it. Pass traits for a what-if. ${RO}`,
      inputSchema: {
        flag: z.string(),
        environment: z.string(),
        identifier: z.string(),
        traits: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    safe(async ({ flag, environment, identifier, traits }) => {
      const snap = await ctx.snapshot();
      findFlag(snap, flag);
      checkEnv(snap, environment);
      const x = await explainFlagForIdentity(ctx.client(), snap, ws, { flag, environment, identifier, traits });
      const lines = [
        `**${x.identifier}** gets \`${x.flag}\` **${x.enabled ? "on" : "off"}**${show(x.value) ? ` (value \`${show(x.value)}\`)` : ""} in ${x.environment}, decided by ${x.decidedBy.replace(/_/g, " ")}${x.segment ? ` (${x.segment})` : ""}.`,
      ];
      if (!x.identityFound) lines.push("", "_Identity not found in Flagsmith; evaluated with the given traits only._");
      lines.push("", "Steps:", ...x.steps.map((s, i) => `${i + 1}. ${s}`));
      if (x.whatWouldChange.length) lines.push("", "What would change it:", ...x.whatWouldChange.map((s) => `- ${s}`));
      return text(lines.join("\n"));
    }),
  );

  server.registerTool(
    "risk_scan",
    {
      title: "Risk scan",
      description: `Risky changes vs a base branch that are not behind a flag (sensitive paths, revert/hotfix history), with suggested flag names, plus hygiene of touched flags. You judge the diff yourself. ${RO}`,
      inputSchema: { base: z.string().default("main") },
      annotations: READ,
    },
    safe(async ({ base }) => {
      if (base.startsWith("-")) return fail(`Invalid base "${base}": give a branch or commit, not an option.`);
      const snap = await ctx.snapshot();
      const review = await reviewChanges(ws, snap, await ctx.refs(snap), { base, llm: null });
      return text(renderReviewMarkdown(review));
    }),
  );

  server.registerTool(
    "hygiene_report",
    {
      title: "Hygiene report",
      description: `Flags breaking team conventions (name pattern, description, owner, max age). Omit flags to check all. ${RO}`,
      inputSchema: { flags: z.array(z.string()).optional() },
      annotations: READ,
    },
    safe(async ({ flags }) => {
      const snap = await ctx.snapshot();
      const c = ws.config.conventions;
      const rules = `Conventions: name ${c.namePattern}, description ${c.requireDescription ? "required" : "optional"}, owner ${c.requireOwner ? "required" : "optional"}${c.maxAgeDays ? `, max age ${c.maxAgeDays} days` : ""}.`;
      return text(`${rules}\n\n${findingsList(hygieneReport(snap, ws, { flags, now: ctx.now() }), "Every flag follows the conventions.")}`);
    }),
  );

  server.registerTool(
    "whats_live",
    {
      title: "What's live",
      description: `Release notes: what is on per environment (rollout, segments, last change) plus commits mentioning flags since a date. ${RO}`,
      inputSchema: { since: z.string().default("1 week ago").describe("Anything `git log --since` accepts, e.g. 2026-11-01 or '2 weeks ago'") },
      annotations: READ,
    },
    safe(async ({ since }) => text(await whatsLive(await ctx.snapshot(), ws, { since }))),
  );

  server.registerTool(
    "list_feature_requests",
    {
      title: "List feature requests",
      description: `Open GitHub issues with the feature label (config github.featureLabel). Pass number for one issue's full body. ${RO}`,
      inputSchema: { number: z.number().int().optional() },
      annotations: { ...READ, openWorldHint: true },
    },
    safe(async ({ number }) => {
      const repo = githubRepo(ctx);
      const token = githubToken(ws.root);
      const label = ws.config.github.featureLabel;
      const issues = await listFeatureRequests({ repo, token, label });
      if (number !== undefined) {
        const i = issues.find((x) => x.number === number);
        if (!i) return fail(`No open issue #${number} labelled "${label}" in ${repo}.`);
        return text(`## #${i.number}\n\n${i.url}\n\n${fenceUntrusted(`${i.title}\n\n${i.body || "(no description)"}`)}`);
      }
      if (!issues.length) return text(`No open issues labelled "${label}" in ${repo}.`);
      const rows = issues.map((i) => [String(i.number), i.createdAt.slice(0, 10), `${i.title} — ${clip(i.body, 160)}`]);
      return text(`Open issues labelled "${label}" in ${repo}. Call again with number for one issue.\n\n${fenceUntrusted(capped(["#", "Created", "Title — summary"], rows))}`);
    }),
  );

  server.registerTool(
    "incident_suspects",
    {
      title: "Incident suspects",
      description: `Flags most likely behind an incident: changed recently and referenced in or near the failing files. ${RO}`,
      inputSchema: {
        files: z.array(z.string()).optional().describe("Files from the stack trace or failing area"),
        sinceHours: z.number().positive().default(24),
      },
      annotations: READ,
    },
    safe(async ({ files, sinceHours }) => {
      const snap = await ctx.snapshot(true);
      const suspects = incidentSuspects(snap, await ctx.refs(snap), { files, sinceHours, now: ctx.now() });
      if (!suspects.length) return text(`No flag changed in the last ${sinceHours}h or referenced near those files.`);
      return text(table(["Flag", "Score", "Why"], suspects.map((s) => [`\`${s.flag}\``, String(s.score), s.reasons.join("; ")])));
    }),
  );

  server.registerTool(
    "rollout_health",
    {
      title: "Rollout health",
      description: `Compare a metric for users with the flag on vs off from a metric URL; breached when on - off > threshold. ${RO}`,
      inputSchema: {
        flag: z.string(),
        environment: z.string(),
        metricUrl: z.string().url(),
        threshold: z.number(),
        metric: z.string().optional(),
      },
      annotations: { ...READ, openWorldHint: true },
    },
    safe(async ({ flag, environment, metricUrl, threshold, metric }) => {
      const h = await rolloutHealth({ flag, environment, metricUrl, threshold, metric });
      const verdict = h.breached
        ? `**Breached**: flag-on exceeds flag-off by ${h.delta} (threshold ${threshold}). Consider propose_kill_switch with this as evidence.`
        : `Healthy: delta ${h.delta} is within threshold ${threshold}.`;
      return text(`${table(["Flag on", "Flag off", "Delta"], [[String(h.on), String(h.off), String(h.delta)]])}\n\n${verdict}`);
    }),
  );

  server.registerTool(
    "experiment_readout",
    {
      title: "Experiment readout",
      description: `Experiment results with a plain-language verdict (winner / keep running / no difference). Omit experiment for all. ${RO}`,
      inputSchema: { experiment: z.string().optional() },
      annotations: READ,
    },
    safe(async ({ experiment }) => {
      const results = readExperimentResults(ws).filter((r) => !experiment || r.experiment === experiment);
      if (!results.length) return experiment ? fail(`No results for experiment "${experiment}".`) : text("No experiment results found.");
      const out = results.map((r) => {
        const rows = r.variants.map((v) => [
          v.name, String(v.users), String(v.conversions), `${Math.round(v.winProbability * 100)}%`, `${Math.round(v.lift * 100)}%`,
        ]);
        return `${experimentReadout(r).summary}\n\nFlag \`${r.flag}\`, metric ${r.primaryMetric}, updated ${r.updatedAt}\n\n${table(["Variant", "Users", "Conversions", "P(best)", "Lift"], rows)}`;
      });
      return text(out.join("\n\n"));
    }),
  );

  server.registerTool(
    "list_plans",
    {
      title: "List plans",
      description: `Change plans proposed by agents and their status (pending, approved, applied, rejected, failed). ${RO}`,
      inputSchema: { status: z.enum(["pending", "approved", "applied", "rejected", "failed"]).optional() },
      annotations: READ,
    },
    safe(async ({ status }) => {
      const plans = listPlans(ws, status);
      if (!plans.length) return text(status ? `No ${status} plans.` : "No plans.");
      return text(table(["Id", "Status", "Title", "Created"], plans.map((p) => [p.id, p.status, p.title, p.createdAt])));
    }),
  );

  server.registerTool(
    "get_plan",
    {
      title: "Get plan",
      description: `One plan's status, preview, evidence and apply results. A change is done only when status is "applied". ${RO}`,
      inputSchema: { id: z.string() },
      annotations: READ,
    },
    safe(async ({ id }) => {
      const plan = getPlan(ws, id);
      return plan ? text(renderPlan(plan)) : fail(`No plan ${id}. Call list_plans.`);
    }),
  );
}
