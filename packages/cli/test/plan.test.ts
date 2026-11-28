import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DevkitConfigSchema, plansDir, type FlagsmithClient, type Plan, type Workspace } from "@flagsmith-devkit/core";
import { approvePlan, planListTable } from "../src/commands/plan.js";
import { parseIssueFile, safeSkeletonPath, splitSkeleton } from "../src/commands/propose-feature.js";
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
    for (const bad of ["/etc/passwd", "C:\\x.ts", "../x.ts", "a/../../x.ts", ".github/workflows/x.yml", "./.github/x.yml", ""]) {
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
});
