import type { FlagsmithClient } from "../api/client.js";
import { createFlag, deleteFlag, fetchSnapshot, setFlagEnabled, setFlagValue, updateFlag } from "../api/flags.js";
import { listSegments, upsertSegmentOverride } from "../api/segments.js";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import { getPlan, planFingerprint, setPlanStatus } from "./store.js";
import type { Plan, PlanAction, PlanActionResult } from "./types.js";

/** Protected environments (config `protectedEnvironments`) this plan changes. Deleting a flag touches all of them. */
export function planTouchesProtected(ws: Workspace, plan: Pick<Plan, "actions">): string[] {
  const protectedEnvs = ws.config.protectedEnvironments;
  const guarded = new Set(protectedEnvs.map((e) => e.toLowerCase()));
  const isProtected = (name: string) => guarded.has(name.toLowerCase());
  const hit = new Set<string>();
  for (const a of plan.actions) {
    if (a.type === "delete_flag") protectedEnvs.forEach((e) => hit.add(e));
    else if (a.type === "create_flag") (a.enableIn ?? []).filter(isProtected).forEach((e) => hit.add(e));
    else if ("environment" in a && isProtected(a.environment)) hit.add(a.environment);
  }
  return [...hit];
}

function describe(a: PlanAction): string {
  switch (a.type) {
    case "create_flag":
      return `created ${a.flag}`;
    case "toggle":
      return `${a.flag} ${a.enabled ? "on" : "off"} in ${a.environment}`;
    case "set_value":
      return `${a.flag} value set in ${a.environment}`;
    case "segment_override":
      return `${a.flag} ${a.enabled ? "on" : "off"} for ${a.segment} in ${a.environment}`;
    case "delete_flag":
      return `deleted ${a.flag}`;
    case "update_flag":
      return `updated ${a.flag}`;
  }
}

async function runAction(ws: Workspace, client: FlagsmithClient, snap: FlagSnapshot, a: PlanAction): Promise<FlagSnapshot> {
  const projectId = ws.config.projectId;
  const env = "environment" in a ? snap.environments.find((e) => e.name === a.environment) : undefined;
  if ("environment" in a && !env) throw new Error(`Unknown environment ${a.environment}.`);
  const flag = snap.flags.find((f) => f.name === a.flag);

  if (a.type === "create_flag") {
    if (flag) throw new Error(`Flag ${a.flag} already exists.`);
    await createFlag(client, projectId, a.flag, a.description);
    const enableIn = a.enableIn ?? [];
    if (!enableIn.length) return snap;
    const fresh = await fetchSnapshot(client, projectId);
    const created = fresh.flags.find((f) => f.name === a.flag);
    for (const name of enableIn) {
      const e = fresh.environments.find((x) => x.name === name);
      const st = created?.states[name];
      if (e && st) await setFlagEnabled(client, e.apiKey, st.featureStateId, true);
    }
    return fresh;
  }

  if (!flag) throw new Error(`Flag ${a.flag} no longer exists in Flagsmith.`);
  const state = env ? flag.states[env.name] : undefined;
  switch (a.type) {
    case "toggle":
      if (!state) throw new Error(`${a.flag} has no state in ${env!.name}.`);
      await setFlagEnabled(client, env!.apiKey, state.featureStateId, a.enabled);
      break;
    case "set_value":
      if (!state) throw new Error(`${a.flag} has no state in ${env!.name}.`);
      await setFlagValue(client, env!.apiKey, state.featureStateId, a.value);
      break;
    case "segment_override": {
      const segment = (await listSegments(client, projectId)).find((s) => s.name === a.segment);
      if (!segment) throw new Error(`Unknown segment ${a.segment}.`);
      await upsertSegmentOverride(client, {
        environmentId: env!.id,
        featureId: flag.id,
        segmentId: segment.id,
        enabled: a.enabled,
        value: a.value,
      });
      break;
    }
    case "delete_flag":
      await deleteFlag(client, projectId, flag.id);
      break;
    case "update_flag":
      await updateFlag(client, projectId, flag.id, { description: a.description });
      break;
  }
  return snap;
}

/**
 * Apply a plan. Only humans call this (VS Code approve button, `devkit plan approve`).
 * Runs actions in order, stops at the first failure and records what finished.
 */
export async function applyPlan(
  ws: Workspace,
  client: FlagsmithClient,
  id: string,
  opts: { confirmProtected?: boolean; fingerprint?: string } = {},
): Promise<Plan> {
  const plan = getPlan(ws, id);
  if (!plan) throw new Error(`No plan ${id}.`);
  if (plan.status !== "pending") throw new Error(`Plan ${id} is ${plan.status}; only pending plans can be applied.`);
  const prot = planTouchesProtected(ws, plan);
  if (prot.length && !opts.confirmProtected) {
    throw new Error(`Plan ${id} changes protected environment(s) ${prot.join(", ")}; confirm to apply.`);
  }

  // Read Flagsmith first: if this fails the plan stays pending and can be retried.
  let snap = await fetchSnapshot(client, ws.config.projectId);

  // Compare-and-set: another approver (or an edit to the file) may have got there first.
  const current = getPlan(ws, id);
  if (current?.status !== "pending") throw new Error(`Plan ${id} is ${current?.status ?? "gone"}; only pending plans can be applied.`);
  if (planFingerprint(current) !== planFingerprint(plan) || (opts.fingerprint && opts.fingerprint !== planFingerprint(current))) {
    throw new Error(`Plan ${id} changed since it was reviewed; review it again.`);
  }
  setPlanStatus(ws, id, "approved");
  const results: PlanActionResult[] = [];
  for (const [i, action] of plan.actions.entries()) {
    try {
      snap = await runAction(ws, client, snap, action);
      results.push({ action: i, ok: true, message: describe(action) });
    } catch (err) {
      const message = (err as Error).message;
      results.push({ action: i, ok: false, message });
      return setPlanStatus(ws, id, "failed", { results, error: `Action ${i + 1} failed: ${message}` });
    }
  }
  return setPlanStatus(ws, id, "applied", { results });
}
