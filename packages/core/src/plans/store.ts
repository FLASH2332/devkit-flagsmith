import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import type { FlagRef } from "../scanner/scan.js";
import { renderPlanPreview } from "./preview.js";
import type { NewPlanInput, Plan, PlanStatus } from "./types.js";

export const PLANS_DIR = ".flagsmith-devkit/plans";

/** Hash of what a human reviews and approves (title + actions); changes if the plan file is edited. */
export function planFingerprint(plan: Pick<Plan, "title" | "actions">): string {
  return createHash("sha256").update(JSON.stringify({ actions: plan.actions, title: plan.title })).digest("hex");
}

export function plansDir(ws: Workspace): string {
  return join(ws.root, PLANS_DIR);
}

function newId(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

function writePlan(ws: Workspace, plan: Plan): void {
  const dir = plansDir(ws);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${plan.id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(plan, null, 2) + "\n");
  renameSync(tmp, file);
}

/** Save a new pending plan and return it. */
export function createPlan(ws: Workspace, snapshot: FlagSnapshot, refs: FlagRef[], input: NewPlanInput, now = new Date()): Plan {
  if (!input.actions.length) throw new Error("A plan needs at least one action.");
  const plan: Plan = {
    id: newId(now),
    title: input.title,
    reason: input.reason,
    source: input.source,
    createdAt: now.toISOString(),
    status: "pending",
    actions: input.actions,
    preview: renderPlanPreview(snapshot, refs, input.actions),
    evidence: input.evidence,
  };
  writePlan(ws, plan);
  return plan;
}

export function getPlan(ws: Workspace, id: string): Plan | undefined {
  if (!/^[\w-]+$/.test(id)) return undefined;
  const file = join(plansDir(ws), `${id}.json`);
  if (!existsSync(file)) return undefined;
  return JSON.parse(readFileSync(file, "utf8")) as Plan;
}

/** All plans, newest first, optionally filtered by status. Unreadable files are skipped. */
export function listPlans(ws: Workspace, status?: PlanStatus): Plan[] {
  const dir = plansDir(ws);
  if (!existsSync(dir)) return [];
  const plans: Plan[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      plans.push(JSON.parse(readFileSync(join(dir, f), "utf8")) as Plan);
    } catch {
      /* half-written or hand-edited file */
    }
  }
  return plans
    .filter((p) => !status || p.status === status)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function setPlanStatus(ws: Workspace, id: string, status: PlanStatus, patch: Partial<Plan> = {}): Plan {
  const plan = getPlan(ws, id);
  if (!plan) throw new Error(`No plan ${id}.`);
  const next: Plan = { ...plan, ...patch, id: plan.id, status, decidedAt: patch.decidedAt ?? new Date().toISOString() };
  writePlan(ws, next);
  return next;
}
