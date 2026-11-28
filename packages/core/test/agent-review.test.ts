import { describe, expect, it, vi } from "vitest";
import { DevkitConfigSchema, type Workspace } from "../src/index.js";
import type { LlmClient } from "../src/llm/client.js";
import { proposeFeature, removeFlagWithModel, renderFeatureProposal, wrapWithModel } from "../src/agent/feature.js";
import { renderReviewMarkdown, reviewChanges } from "../src/agent/review.js";
import { riskScan, suggestFlagName, trimDiff } from "../src/agent/risk.js";
import { SNAPSHOT } from "./fixtures.js";

vi.mock("../src/agent/hygiene.js", () => ({ hygieneReport: () => [] }));
const changed = vi.hoisted(() => ({ files: ["src/payments/charge.ts", "src/ui/button.ts"] }));
vi.mock("../src/git/git.js", () => ({
  gitChangedFiles: () => changed.files,
  gitRoot: () => "/",
}));

const ws: Workspace = {
  root: "/nonexistent-devkit-root",
  config: DevkitConfigSchema.parse({ projectId: 1 }),
  deps: { rules: [] },
  experiments: { experiments: [] },
  adminKey: "k",
  apiUrl: "http://flagsmith.test/api/v1",
};
const opts = { base: "main", snapshot: SNAPSHOT };
const fake = (reply: unknown, lastError?: string) => ({ completeJson: async () => reply, lastError }) as unknown as LlmClient;

describe("riskScan", () => {
  it("flags payments path", () => {
    const f = riskScan(ws, [], { ...opts, files: ["src/payments/charge.ts", "src/ui/button.ts"] });
    expect(f.map((x) => x.file)).toEqual(["src/payments/charge.ts"]);
    expect(f[0]!.score).toBeGreaterThanOrEqual(6);
    expect(f[0]!.suggestedFlag).toBe("payments_charge");
    expect(f[0]!.source).toBe("rules");
  });
  it("skips files that already reference a flag", () => {
    const refs = [{ key: "x", file: "src/payments/charge.ts", line: 1, column: 0, endColumn: 1, snippet: "", kind: "call" as const }];
    expect(riskScan(ws, refs, { ...opts, files: ["src/payments/charge.ts"] })).toEqual([]);
  });
});

describe("trimDiff / suggestFlagName", () => {
  it("trimDiff caps size", () => {
    expect(trimDiff("a".repeat(100), 10)).toBe("a".repeat(10) + "\n[diff trimmed: 90 chars omitted]");
    expect(trimDiff("short", 10)).toBe("short");
  });
  it("suggestFlagName avoids collision", () => {
    expect(suggestFlagName("src/payments/charge.ts", [])).toBe("payments_charge");
    expect(suggestFlagName("src/payments/charge.ts", ["payments_charge"])).toBe("payments_charge_v2");
  });
});

describe("reviewChanges", () => {
  it("without model returns rules only", async () => {
    const r = await reviewChanges(ws, SNAPSHOT, [], { base: "main", llm: null, diff: "" });
    expect(r.usedModel).toBe(false);
    expect(r.findings.map((f) => f.source)).toEqual(["rules"]);
    expect(renderReviewMarkdown(r)).toContain("Model: not configured");
  });

  it("merges model confirm/drop/add", async () => {
    const cfg = { ...ws, config: DevkitConfigSchema.parse({ projectId: 1, risk: { sensitivePaths: ["**/payments/**", "**/ui/**"] } }) };
    const llm = fake({
      findings: [
        { file: "src/payments/charge.ts", score: 9, reasons: ["moves money"], suggestedFlag: "Charge V3!", verdict: "confirm" },
        { file: "src/ui/button.ts", score: 1, reasons: [], verdict: "drop" },
        { file: "src/auth/login.ts", score: 8, reasons: ["auth change"], suggestedFlag: "loginFlow", existingFlag: "nope", verdict: "add" },
      ],
    });
    changed.files = [...changed.files, "src/auth/login.ts"];
    const r = await reviewChanges(cfg, SNAPSHOT, [], { base: "main", llm, diff: "diff" });
    changed.files = changed.files.slice(0, 2);
    expect(r.usedModel).toBe(true);
    const by = Object.fromEntries(r.findings.map((f) => [f.file, f]));
    expect(Object.keys(by).sort()).toEqual(["src/auth/login.ts", "src/payments/charge.ts"]);
    expect(by["src/payments/charge.ts"]!.source).toBe("both");
    expect(by["src/payments/charge.ts"]!.suggestedFlag).toBe("charge_v3");
    expect(by["src/payments/charge.ts"]!.reasons).toContain("moves money");
    expect(by["src/auth/login.ts"]!.source).toBe("model");
    expect(by["src/auth/login.ts"]!.suggestedFlag).toBe("login_flow");
    expect(by["src/auth/login.ts"]!.existingFlag).toBeUndefined();
    const md = renderReviewMarkdown(r, { approveHint: true });
    expect(md).toContain("Reply /flag approve login_flow to create it");
    expect(md).toContain("[rules+model]");
  });

  it("ignores model findings for files outside the change", async () => {
    const llm = fake({
      findings: [
        { file: "../etc/passwd", score: 9, reasons: ["x"], verdict: "add" },
        { file: "src/other.ts", score: 9, reasons: ["x"], verdict: "add" },
      ],
    });
    const r = await reviewChanges(ws, SNAPSHOT, [], { base: "main", llm, diff: "" });
    expect(r.findings.map((f) => f.file)).toEqual(["src/payments/charge.ts"]);
  });

  it("falls back when model returns null", async () => {
    const r = await reviewChanges(ws, SNAPSHOT, [], { base: "main", llm: fake(null, "HTTP 500"), diff: "" });
    expect(r.usedModel).toBe(false);
    expect(r.modelError).toBe("HTTP 500");
    expect(r.findings).toHaveLength(1);
    expect(renderReviewMarkdown(r)).toContain("Model: failed (HTTP 500)");
  });
});

describe("feature", () => {
  it("proposeFeature validates flag name against conventions", async () => {
    const llm = fake({ flag: "New Checkout Flow!", summary: "s", rollout: ["development: on"], skeleton: [], risks: [] });
    const p = await proposeFeature(ws, SNAPSHOT, llm, { title: "t", body: "b" });
    expect(p?.flag).toBe("new_checkout_flow");
    const dup = await proposeFeature(ws, SNAPSHOT, fake({ flag: "dark_mode" }), { title: "t", body: "b" });
    expect(dup?.flag).toBe("dark_mode_v2");
    expect(await proposeFeature(ws, SNAPSHOT, fake(null), { title: "t", body: "b" })).toBeNull();
    expect(renderFeatureProposal(p!, { approveHint: true })).toContain("/flag approve new_checkout_flow");
  });

  it("rejects names that cannot satisfy a strict namePattern", async () => {
    const strict = { ...ws, config: DevkitConfigSchema.parse({ projectId: 1, conventions: { namePattern: "^(feat|exp)_[a-z_]+$" } }) };
    expect(await proposeFeature(strict, SNAPSHOT, fake({ flag: "New Checkout" }), { title: "t", body: "b" })).toBeNull();
    expect((await proposeFeature(strict, SNAPSHOT, fake({ flag: "feat_new_checkout" }), { title: "t", body: "b" }))?.flag).toBe("feat_new_checkout");
  });

  it("wrapWithModel / removeFlagWithModel sanity-check the reply", async () => {
    const file = { path: "a.ts", content: "x" };
    const finding = { file: "a.ts", score: 8, reasons: [], source: "rules" as const };
    expect(await wrapWithModel(fake({ content: "if (isFeatureEnabled('f')) {}" }), file, finding, "f")).toContain("isFeatureEnabled");
    expect(await wrapWithModel(fake({ content: "no" }), file, finding, "f")).toBeNull();
    expect(await removeFlagWithModel(fake({ content: "clean" }), file, "f", "on")).toBe("clean");
    expect(await removeFlagWithModel(fake({ content: "still f" }), file, "f", "on")).toBeNull();
    expect(await removeFlagWithModel(fake(null), file, "f", "off")).toBeNull();
  });
});
