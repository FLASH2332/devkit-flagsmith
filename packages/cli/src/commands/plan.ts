import type { Command } from "commander";
import { createInterface } from "node:readline/promises";
import {
  applyPlan,
  getPlan,
  listPlans,
  planFingerprint,
  planTouchesProtected,
  setPlanStatus,
  type FlagsmithClient,
  type Plan,
  type PlanStatus,
  type Workspace,
} from "@flagsmith-devkit/core";
import type { Context, GlobalOptions } from "../context.js";
import { fail, pc, printJson, table } from "../output/format.js";

const STATUSES: PlanStatus[] = ["pending", "approved", "applied", "rejected", "failed"];

const statusLabel = (s: PlanStatus): string =>
  ({ pending: pc.yellow(s), approved: pc.cyan(s), applied: pc.green(s), rejected: pc.gray(s), failed: pc.red(s) })[s];

const formatResult = (r: { action: number; ok: boolean; message: string }): string =>
  r.ok ? pc.green(`✓ ${r.action + 1}. ${r.message}`) : pc.red(`✗ ${r.action + 1}. ${r.message}`);

export function planListTable(plans: Plan[]): string {
  const t = table(["id", "status", "title", "created", "source"]);
  for (const p of plans) t.push([p.id, statusLabel(p.status), p.title, p.createdAt.slice(0, 16).replace("T", " "), p.source]);
  return t.toString();
}

export function planDetails(plan: Plan): string {
  const lines = [
    pc.bold(plan.title),
    `${pc.gray("id:")}      ${plan.id}`,
    `${pc.gray("status:")}  ${statusLabel(plan.status)}`,
    `${pc.gray("source:")}  ${plan.source}`,
    `${pc.gray("created:")} ${plan.createdAt}`,
    "",
    pc.bold("Reason"),
    plan.reason,
    "",
    pc.bold("Preview"),
    plan.preview.trimEnd(),
  ];
  if (plan.evidence) lines.push("", pc.bold("Evidence"), plan.evidence.trimEnd());
  if (plan.results?.length) lines.push("", pc.bold("Results"), ...plan.results.map(formatResult));
  if (plan.error) lines.push("", pc.red(plan.error));
  return lines.join("\n");
}

export type ApproveOutcome = { kind: "blocked"; protectedEnvs: string[] } | { kind: "done"; plan: Plan };

/** Apply a plan unless it touches protected environments and the human did not pass --yes-production. */
export async function approvePlan(
  ws: Workspace,
  client: FlagsmithClient,
  id: string,
  opts: { yesProduction?: boolean; fingerprint?: string },
): Promise<ApproveOutcome> {
  const plan = getPlan(ws, id);
  if (!plan) throw new Error(`No plan ${id}.`);
  if (plan.status !== "pending") throw new Error(`Plan ${id} is ${plan.status}; nothing to do.`);
  const protectedEnvs = planTouchesProtected(ws, plan);
  if (protectedEnvs.length && !opts.yesProduction) return { kind: "blocked", protectedEnvs };
  return { kind: "done", plan: await applyPlan(ws, client, id, { confirmProtected: !!opts.yesProduction, fingerprint: opts.fingerprint }) };
}

/** Lines to print after approving, and the process exit code (1 when the plan failed). */
export function approvalReport(plan: Plan): { lines: string[]; exitCode: number } {
  const lines = (plan.results ?? []).map(formatResult);
  lines.push(plan.status === "applied" ? pc.green(`Plan ${plan.id} applied.`) : pc.red(plan.error ?? `Plan ${plan.id} ${plan.status}.`));
  return { lines, exitCode: plan.status === "failed" ? 1 : 0 };
}

/** Reject a pending plan; throws for unknown or already decided plans. */
export function rejectPlan(ws: Workspace, id: string, reason?: string): Plan {
  const plan = getPlan(ws, id);
  if (!plan) throw new Error(`No plan ${id}.`);
  if (plan.status !== "pending") throw new Error(`Plan ${id} is ${plan.status}; only pending plans can be rejected.`);
  return setPlanStatus(ws, id, "rejected", reason ? { error: `Rejected: ${reason}` } : {});
}

/** Run a command body; known failures (unknown plan, wrong status, API errors) print one line, not a stack. */
async function orFail<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

/** The agent-proposed change queue: list, inspect, approve (apply) or reject. Approving is the human step. */
export function registerPlan(program: Command, ctx: () => Context) {
  const json = () => program.opts<GlobalOptions>().json;
  const plan = program.command("plan").description("Review and approve changes proposed by agents");

  plan
    .command("list")
    .description("List plans")
    .option("--status <status>", `filter by status (${STATUSES.join("|")})`)
    .action((opts: { status?: string }) => {
      if (opts.status && !STATUSES.includes(opts.status as PlanStatus)) fail(`Unknown status ${opts.status}.`);
      const plans = listPlans(ctx().ws, opts.status as PlanStatus | undefined);
      if (json()) return printJson(plans);
      if (!plans.length) return console.log(pc.gray("No plans."));
      console.log(planListTable(plans));
    });

  plan
    .command("show <id>")
    .description("Show a plan with its preview, evidence and results")
    .action((id: string) => {
      const p = getPlan(ctx().ws, id) ?? fail(`No plan ${id}.`);
      if (json()) return printJson(p);
      console.log(planDetails(p));
    });

  plan
    .command("approve <id>")
    .description("Apply a pending plan to Flagsmith")
    .option("--yes-production", "confirm changes to protected environments")
    .action(async (id: string, opts: { yesProduction?: boolean }) => {
      const c = ctx();
      // The approval is the human step: an agent running this from a shell has no terminal to answer from.
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        fail(`Approving needs a person at an interactive terminal. Run \`devkit plan approve ${id}\` yourself, or approve it in VS Code.`);
      }
      const pending = getPlan(c.ws, id) ?? fail(`No plan ${id}.`);
      if (pending.status === "pending") {
        console.log(planDetails(pending));
        if (!(await confirm("Apply this change to Flagsmith? [y/N] "))) {
          console.log("Not applied.");
          return;
        }
      }
      const out = await orFail(() => approvePlan(c.ws, c.client, id, { ...opts, fingerprint: planFingerprint(pending) }));
      if (out.kind === "blocked") {
        console.error(pc.red(`Plan ${id} changes protected environment(s): ${out.protectedEnvs.join(", ")}.`));
        console.error(`Review it with \`devkit plan show ${id}\`, then re-run with --yes-production to apply.`);
        process.exit(1);
      }
      const applied = out.plan;
      const report = approvalReport(applied);
      if (json()) printJson(applied);
      else report.lines.forEach((l) => console.log(l));
      if (report.exitCode) process.exit(report.exitCode);
    });

  plan
    .command("reject <id>")
    .description("Reject a pending plan")
    .option("--reason <text>", "why it was rejected")
    .action(async (id: string, opts: { reason?: string }) => {
      const rejected = await orFail(() => rejectPlan(ctx().ws, id, opts.reason));
      if (json()) return printJson(rejected);
      console.log(`Plan ${id} rejected.`);
    });
}
