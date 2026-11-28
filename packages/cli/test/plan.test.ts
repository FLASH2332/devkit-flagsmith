import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DevkitConfigSchema, FlagsmithClient, plansDir, type Plan, type Workspace } from "@flagsmith-devkit/core";
import { approvalReport, approvePlan, planListTable, rejectPlan } from "../src/commands/plan.js";
import { parseIssueFile, resolveWritable, safeSkeletonPath, splitSkeleton } from "../src/commands/propose-feature.js";
import { exitCodeFor, severityOfScore } from "../src/commands/review.js";

let root: string;
let ws: Workspace;

const plan = (over: Partial<Plan> = {}): Plan => ({
  id: "20261128-101500-abcd",
  title: "Turn checkout on in production",
  reason: "launch",
  source: "mcp:propose_toggle",
  createdAt: "2026-11-28T10:15:00.000Z",
  status: "pending",
  actions: [{ type: "toggle", flag: "checkout", environment: "production", enabled: true }],
  preview: "preview",
  ...over,
});

function save(p: Plan) {
  mkdirSync(plansDir(ws), { recursive: true });
  writeFileSync(join(plansDir(ws), `${p.id}.json`), JSON.stringify(p));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "devkit-cli-"));
  ws = {
    root,
    config: DevkitConfigSchema.parse({ projectId: 1, protectedEnvironments: ["production"] }),
    deps: { rules: [] },
    experiments: { experiments: [] },
    adminKey: "k",
    apiUrl: "http://flagsmith.test/api/v1",
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("plan approve", () => {
  it("refuses a protected environment without --yes-production and makes no API call", async () => {
    save(plan());
    const request = vi.fn();
    const client = new Proxy({}, { get: () => request }) as unknown as FlagsmithClient;
    const out = await approvePlan(ws, client, plan().id, {});
    expect(out).toEqual({ kind: "blocked", protectedEnvs: ["production"] });
    expect(request).not.toHaveBeenCalled();
  });
});

/** Fake Admin API: three environments, one flag `dark_mode`; failPath makes matching writes 404. */
function fakeClient(failPath?: RegExp) {
  const calls: string[] = [];
  const envs = [
    { id: 1, name: "development", api_key: "d", project: 1 },
    { id: 3, name: "production", api_key: "p", project: 1 },
  ];
  const features = [{ id: 2, name: "dark_mode", type: "STANDARD", description: "", created_date: "2026-01-01T00:00:00Z",
    initial_value: null, default_enabled: false, is_archived: false, tags: [], owners: [] }];
  const states = envs.map((e) => ({ id: 200 + e.id, feature: 2, environment: e.id, enabled: true,
    feature_state_value: null, identity: null, feature_segment: null }));
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("http://flagsmith.test/api/v1", "");
    if (method !== "GET") calls.push(`${method} ${path}`);
    if (failPath?.test(path) && method !== "GET") return new Response("nope", { status: 404 });
    let body: unknown = [];
    if (path.startsWith("/environments/?")) body = envs;
    else if (path.startsWith("/projects/1/features/?")) body = features;
    else if (path.startsWith("/features/featurestates/?environment=")) {
      const env = Number(/environment=(\d+)/.exec(path)![1]);
      body = states.filter((s) => s.environment === env);
    } else if (method !== "GET") body = {};
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { client: new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl }), calls };
}

describe("plan approve (confirmed)", () => {
  const off = plan({ actions: [{ type: "toggle", flag: "dark_mode", environment: "production", enabled: false }] });

  it("applies a protected plan with --yes-production", async () => {
    save(off);
    const { client, calls } = fakeClient();
    const out = await approvePlan(ws, client, off.id, { yesProduction: true });
    expect(out.kind === "done" && out.plan.status).toBe("applied");
    expect(calls).toEqual(["PATCH /environments/p/featurestates/203/"]);
    expect(approvalReport((out as { plan: Plan }).plan).exitCode).toBe(0);
  });

  it("a failed plan reports the failing action and exits 1", async () => {
    save(off);
    const { client } = fakeClient(/featurestates/);
    const out = await approvePlan(ws, client, off.id, { yesProduction: true });
    const report = approvalReport((out as { plan: Plan }).plan);
    expect(report.exitCode).toBe(1);
    expect(report.lines.join(" ")).toContain("✗");
  });
});

describe("plan approve (status)", () => {
  it("refuses a plan that is not pending, before any protected-env prompt", async () => {
    save(plan({ status: "applied" }));
    const { client, calls } = fakeClient();
    await expect(approvePlan(ws, client, plan().id, {})).rejects.toThrow(/is applied; nothing to do/);
    expect(calls).toEqual([]);
  });
});

describe("plan reject", () => {
  it("rejects a pending plan with a reason", () => {
    save(plan());
    const r = rejectPlan(ws, plan().id, "not now");
    expect(r.status).toBe("rejected");
    expect(r.error).toContain("not now");
  });

  it("refuses a plan that is not pending", () => {
    save(plan({ status: "applied" }));
    expect(() => rejectPlan(ws, plan().id)).toThrow(/only pending/);
  });
});

describe("plan list", () => {
  it("shows id, status, title and source", () => {
    const out = planListTable([plan()]);
    for (const s of ["20261128-101500-abcd", "pending", "Turn checkout on in production", "mcp:propose_toggle", "2026-11-28 10:15"]) {
      expect(out).toContain(s);
    }
  });
});

describe("review exit code", () => {
  it("maps risk scores to severities", () => {
    expect([8, 7, 5, 4, 3].map(severityOfScore)).toEqual(["error", "error", "warning", "warning", "info"]);
  });

  it("fails only at or above --fail-on", () => {
    const warn = [{ severity: "warning" as const }];
    expect(exitCodeFor(warn, "error")).toBe(0);
    expect(exitCodeFor(warn, "warning")).toBe(1);
    expect(exitCodeFor(warn, "info")).toBe(1);
    expect(exitCodeFor([{ severity: "error" }], "error")).toBe(1);
    expect(exitCodeFor([], "info")).toBe(0);
  });
});

describe("propose-feature helpers", () => {
  it("accepts relative in-repo paths and rejects unsafe ones", () => {
    expect(safeSkeletonPath("src/a/b.ts")).toBe("src/a/b.ts");
    expect(safeSkeletonPath("./src\\b.ts")).toBe("src/b.ts");
    for (const bad of ["/etc/passwd", "C:\\x.ts", "../x.ts", "a/../../x.ts", ".github/workflows/x.yml", "./.github/x.yml", ".GitHub/workflows/x.yml", ".git/hooks/pre-commit", ".git./config", ".git /config", ".github./x.yml","./.git/config", "sub/.git/config", ".GIT\\config", ""]) {
      expect(safeSkeletonPath(bad), bad).toBeUndefined();
    }
  });

  it("splits skeleton files into safe and skipped", () => {
    const { safe, skipped } = splitSkeleton([
      { file: "src/ok.ts", language: "ts", code: "x" },
      { file: "../bad.ts", language: "ts", code: "y" },
    ]);
    expect(safe.map((f) => f.path)).toEqual(["src/ok.ts"]);
    expect(skipped).toEqual(["../bad.ts"]);
  });

  it("parses a request file: first line is the title", () => {
    expect(parseIssueFile("# Dark mode\n\nUsers want it.\n")).toEqual({ title: "Dark mode", body: "Users want it." });
  });

  it("skips existing files and symlinked directories", () => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "have.ts"), "x");
    expect(resolveWritable(root, "src/have.ts")).toEqual({ skip: "exists" });
    expect(resolveWritable(root, "src/new/deep.ts")).toEqual({ target: join(root, "src/new/deep.ts") });

    const outside = mkdtempSync(join(tmpdir(), "devkit-outside-"));
    try {
      symlinkSync(outside, join(root, "link"), "junction");
      expect(resolveWritable(root, "link/evil.ts")).toEqual({ skip: "symlink" });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
