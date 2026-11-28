import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyPlan,
  createPlan,
  DevkitConfigSchema,
  FlagsmithClient,
  getPlan,
  listPlans,
  planFingerprint,
  planTouchesProtected,
  setPlanStatus,
  type Workspace,
} from "../src/index.js";
import { ref, SNAPSHOT } from "./fixtures.js";

let root: string;
let ws: Workspace;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "devkit-plans-"));
  ws = {
    root,
    config: DevkitConfigSchema.parse({ projectId: 1 }),
    deps: { rules: [] },
    experiments: { experiments: [] },
    adminKey: "k",
    apiUrl: "http://flagsmith.test/api/v1",
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Fake Admin API: one project, envs from SNAPSHOT, feature states per flag; records writes. */
function fakeClient(opts: { failPath?: RegExp } = {}) {
  const calls: string[] = [];
  const envs = SNAPSHOT.environments.map((e) => ({ id: e.id, name: e.name, api_key: e.apiKey, project: 1 }));
  const features = SNAPSHOT.flags.map((f) => ({
    id: f.id, name: f.name, type: "STANDARD", description: "", created_date: f.createdDate,
    initial_value: null, default_enabled: false, is_archived: false, tags: [], owners: [],
  }));
  const states = envs.flatMap((e) =>
    SNAPSHOT.flags.map((f) => ({
      id: f.id * 100 + e.id, feature: f.id, environment: e.id, enabled: f.states[e.name]?.enabled ?? false,
      feature_state_value: null, identity: null, feature_segment: null,
    })),
  );
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("http://flagsmith.test/api/v1", "");
    if (method !== "GET") calls.push(`${method} ${path}`);
    if (opts.failPath?.test(path) && method !== "GET") return new Response("not found", { status: 404 });
    let body: unknown = [];
    if (path.startsWith("/environments/?")) body = envs;
    else if (path.startsWith("/projects/1/features/?")) body = features;
    else if (path.startsWith("/features/featurestates/?environment=")) {
      const env = Number(/environment=(\d+)/.exec(path)![1]);
      body = states.filter((s) => s.environment === env);
    } else if (path.startsWith("/projects/1/audit/")) body = [];
    else if (method !== "GET") body = {};
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { client: new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl }), calls };
}

describe("plans", () => {
  it("createPlan writes pending plan with preview", () => {
    const plan = createPlan(ws, SNAPSHOT, [ref("new_checkout", "src/Checkout.tsx")], {
      title: "Turn on new_checkout in staging",
      reason: "ready for QA",
      source: "test",
      actions: [{ type: "toggle", flag: "new_checkout", environment: "production", enabled: true }],
    });
    expect(plan.status).toBe("pending");
    expect(plan.id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
    expect(plan.preview).toContain("`new_checkout` **on** in **production** (now **off**)");
    expect(plan.preview).toContain("src/Checkout.tsx");
    expect(getPlan(ws, plan.id)?.title).toBe("Turn on new_checkout in staging");
  });

  it("listPlans filters by status", () => {
    const a = createPlan(ws, SNAPSHOT, [], { title: "a", reason: "", source: "t", actions: [{ type: "delete_flag", flag: "old_pricing" }] });
    createPlan(ws, SNAPSHOT, [], { title: "b", reason: "", source: "t", actions: [{ type: "delete_flag", flag: "old_pricing" }] });
    setPlanStatus(ws, a.id, "rejected");
    expect(listPlans(ws)).toHaveLength(2);
    expect(listPlans(ws, "pending").map((p) => p.title)).toEqual(["b"]);
  });

  it("planTouchesProtected detects production", () => {
    expect(planTouchesProtected(ws, { actions: [{ type: "toggle", flag: "x", environment: "production", enabled: false }] })).toEqual(["production"]);
    expect(planTouchesProtected(ws, { actions: [{ type: "toggle", flag: "x", environment: "staging", enabled: false }] })).toEqual([]);
    expect(planTouchesProtected(ws, { actions: [{ type: "delete_flag", flag: "x" }] })).toEqual(["production"]);
  });

  it("applyPlan refuses protected without confirm", async () => {
    const { client, calls } = fakeClient();
    const plan = createPlan(ws, SNAPSHOT, [], { title: "kill", reason: "", source: "t", actions: [{ type: "toggle", flag: "dark_mode", environment: "production", enabled: false }] });
    await expect(applyPlan(ws, client, plan.id)).rejects.toThrow(/protected/);
    expect(calls).toEqual([]);
    const done = await applyPlan(ws, client, plan.id, { confirmProtected: true });
    expect(done.status).toBe("applied");
    expect(calls).toEqual(["PATCH /environments/p/featurestates/203/"]);
  });

  it("applyPlan records partial failure", async () => {
    const { client } = fakeClient({ failPath: /featurestates\/102\//});
    const plan = createPlan(ws, SNAPSHOT, [], {
      title: "two", reason: "", source: "t",
      actions: [
        { type: "toggle", flag: "new_checkout", environment: "development", enabled: false },
        { type: "toggle", flag: "new_checkout", environment: "staging", enabled: false },
      ],
    });
    const done = await applyPlan(ws, client, plan.id);
    expect(done.status).toBe("failed");
    expect(done.results).toHaveLength(2);
    expect(done.results![0]!.ok).toBe(true);
    expect(done.results![1]!.ok).toBe(false);
    expect(done.error).toMatch(/Action 2 failed/);
  });

  it("applyPlan fails clearly when the flag is gone", async () => {
    const { client } = fakeClient();
    const plan = createPlan(ws, SNAPSHOT, [], { title: "x", reason: "", source: "t", actions: [{ type: "toggle", flag: "renamed_flag", environment: "staging", enabled: true }] });
    const done = await applyPlan(ws, client, plan.id);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/no longer exists/);
  });

  it("applyPlan rejects plans that are not pending", async () => {
    const { client } = fakeClient();
    const plan = createPlan(ws, SNAPSHOT, [], { title: "x", reason: "", source: "t", actions: [{ type: "delete_flag", flag: "old_pricing" }] });
    setPlanStatus(ws, plan.id, "rejected");
    await expect(applyPlan(ws, client, plan.id, { confirmProtected: true })).rejects.toThrow(/rejected/);
  });

  it("applyPlan refuses a plan that is already approved (no double apply)", async () => {
    const { client } = fakeClient();
    const plan = createPlan(ws, SNAPSHOT, [], { title: "x", reason: "", source: "t", actions: [{ type: "toggle", flag: "new_checkout", environment: "staging", enabled: true }] });
    setPlanStatus(ws, plan.id, "approved");
    await expect(applyPlan(ws, client, plan.id)).rejects.toThrow(/approved/);
  });

  it("applyPlan leaves the plan pending when Flagsmith cannot be read", async () => {
    const broken = new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl: (async () => new Response("bad gateway", { status: 502 })) as typeof fetch });
    const plan = createPlan(ws, SNAPSHOT, [], { title: "x", reason: "", source: "t", actions: [{ type: "toggle", flag: "new_checkout", environment: "staging", enabled: true }] });
    await expect(applyPlan(ws, broken, plan.id)).rejects.toThrow(/502/);
    expect(getPlan(ws, plan.id)?.status).toBe("pending");
  });

  it("applyPlan refuses when the fingerprint no longer matches", async () => {
    const { client } = fakeClient();
    const plan = createPlan(ws, SNAPSHOT, [], { title: "x", reason: "", source: "t", actions: [{ type: "toggle", flag: "new_checkout", environment: "staging", enabled: true }] });
    const seen = planFingerprint(plan);
    setPlanStatus(ws, plan.id, "pending", { actions: [{ type: "toggle", flag: "new_checkout", environment: "production", enabled: true }] });
    await expect(applyPlan(ws, client, plan.id, { confirmProtected: true, fingerprint: seen })).rejects.toThrow(/changed since/);
    expect(getPlan(ws, plan.id)?.status).toBe("pending");
    expect(planFingerprint(plan)).toBe(seen);
    expect(planFingerprint({ ...plan, title: "y" })).not.toBe(seen);
  });
});
