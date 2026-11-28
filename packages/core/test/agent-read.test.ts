import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DevkitConfigSchema,
  evaluateSegment,
  experimentReadout,
  explainFlagForIdentity,
  FlagsmithClient,
  hygieneReport,
  incidentSuspects,
  listFeatureRequests,
  readExperimentResults,
  repoFromRemote,
  rolloutHealth,
  whatsLive,
  type ApiSegment,
  type ExperimentResult,
  type Workspace,
} from "../src/index.js";
import { NOW, ref, SNAPSHOT } from "./fixtures.js";

let root: string;
let ws: Workspace;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "devkit-read-"));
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

const seg = (id: number, name: string, conditions: { operator: string; property: string | null; value: string | null }[]): ApiSegment => ({
  id, name, rules: [{ type: "ALL", rules: [{ type: "ANY", conditions }] }],
});
const PRO = seg(10, "pro_users", [{ operator: "EQUAL", property: "plan", value: "pro" }]);

/** Fake Admin API for new_checkout (id 1) in production (id 3, key "p"). */
function explainClient(opts: { identity?: boolean; traits?: Record<string, unknown>; override?: boolean }) {
  const fetchImpl = (async (url: string) => {
    const path = String(url).replace("http://flagsmith.test/api/v1", "");
    let body: unknown = [];
    if (path.startsWith("/environments/p/identities/?q=")) body = opts.identity ? [{ id: 7, identifier: "user_1" }] : [];
    else if (path.includes("/identities/7/traits/")) body = Object.entries(opts.traits ?? {}).map(([trait_key, v]) => ({ trait_key, string_value: String(v) }));
    else if (path.includes("/identities/7/featurestates/"))
      body = opts.override ? [{ id: 900, feature: 1, environment: 3, enabled: true, feature_state_value: null, identity: 7, feature_segment: null }] : [];
    else if (path.startsWith("/features/featurestates/?environment=3"))
      body = [
        { id: 10, feature: 1, environment: 3, enabled: false, feature_state_value: null, identity: null, feature_segment: null },
        { id: 11, feature: 1, environment: 3, enabled: true, feature_state_value: null, identity: null, feature_segment: 55 },
      ];
    else if (path.startsWith("/features/feature-segments/")) body = [{ id: 55, segment: 10, priority: 0 }];
    else if (path.startsWith("/projects/1/segments/")) body = [PRO];
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl });
}
const base = { flag: "new_checkout", environment: "production", identifier: "user_1" };

describe("explainFlagForIdentity", () => {
  it("identity override wins", async () => {
    const r = await explainFlagForIdentity(explainClient({ identity: true, traits: { plan: "pro" }, override: true }), SNAPSHOT, ws, base);
    expect(r).toMatchObject({ decidedBy: "identity_override", enabled: true, identityFound: true });
    expect(r.whatWouldChange[0]).toMatch(/Remove the identity override/);
  });

  it("segment match", async () => {
    const r = await explainFlagForIdentity(explainClient({ identity: true, traits: { plan: "pro" } }), SNAPSHOT, ws, base);
    expect(r).toMatchObject({ decidedBy: "segment", segment: "pro_users", enabled: true });
    expect(r.steps.join(" ")).toContain("pro_users");
  });

  it("unknown identity falls back to environment default", async () => {
    const r = await explainFlagForIdentity(explainClient({ identity: false }), SNAPSHOT, ws, base);
    expect(r).toMatchObject({ identityFound: false, decidedBy: "environment_default", enabled: false });
    expect(r.whatWouldChange.join(" ")).toContain("pro_users");
  });

  it("what-if traits can flip an unknown identity into a segment", async () => {
    const r = await explainFlagForIdentity(explainClient({ identity: false }), SNAPSHOT, ws, { ...base, traits: { plan: "pro" } });
    expect(r.decidedBy).toBe("segment");
  });
});

describe("evaluateSegment operators", () => {
  const cases: [string, string | null, string | null, Record<string, unknown>, boolean][] = [
    ["EQUAL", "plan", "pro", { plan: "pro" }, true],
    ["EQUAL", "plan", "pro", { plan: "free" }, false],
    ["EQUAL", "age", "30", { age: 30 }, true],
    ["NOT_EQUAL", "plan", "pro", { plan: "free" }, true],
    ["GREATER_THAN", "age", "18", { age: 19 }, true],
    ["GREATER_THAN", "age", "18", { age: 18 }, false],
    ["GREATER_THAN_INCLUSIVE", "age", "18", { age: 18 }, true],
    ["LESS_THAN", "age", "18", { age: 17 }, true],
    ["LESS_THAN_INCLUSIVE", "age", "18", { age: 19 }, false],
    ["CONTAINS", "email", "@acme", { email: "a@acme.com" }, true],
    ["NOT_CONTAINS", "email", "@acme", { email: "a@acme.com" }, false],
    ["REGEX", "email", "@acme\\.com$", { email: "a@acme.com" }, true],
    ["IN", "country", "us, ca", { country: "ca" }, true],
    ["IN", "country", "us,ca", { country: "de" }, false],
    ["IS_SET", "plan", null, { plan: "x" }, true],
    ["IS_SET", "plan", null, {}, false],
    ["IS_NOT_SET", "plan", null, {}, true],
    ["MODULO", "id", "3|1", { id: 7 }, true],
    ["MODULO", "id", "3|1", { id: 8 }, false],
    ["PERCENTAGE_SPLIT", null, "100", {}, true],
    ["PERCENTAGE_SPLIT", null, "0", {}, false],
  ];
  it.each(cases)("%s %s %s %j -> %s", (operator, property, value, traits, expected) => {
    expect(evaluateSegment(seg(1, "s", [{ operator, property, value }]), traits, "user_1")).toBe(expected);
  });

  it("ALL / ANY / NONE rules combine", () => {
    const s: ApiSegment = {
      id: 2, name: "s",
      rules: [{ type: "ALL", rules: [
        { type: "ANY", conditions: [{ operator: "EQUAL", property: "a", value: "1" }, { operator: "EQUAL", property: "b", value: "1" }] },
        { type: "NONE", conditions: [{ operator: "EQUAL", property: "banned", value: "true" }] },
      ] }],
    };
    expect(evaluateSegment(s, { b: 1 }, "k")).toBe(true);
    expect(evaluateSegment(s, { b: 1, banned: true }, "k")).toBe(false);
    expect(evaluateSegment(s, {}, "k")).toBe(false);
  });

  it("a segment with no rules matches nobody", () => {
    expect(evaluateSegment({ id: 9, name: "empty", rules: [] }, {}, "k")).toBe(false);
  });

  it("percentage split is deterministic per identity", () => {
    const s = seg(3, "half", [{ operator: "PERCENTAGE_SPLIT", property: null, value: "50" }]);
    const hits = Array.from({ length: 400 }, (_, i) => evaluateSegment(s, {}, `user_${i}`)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(140);
    expect(hits).toBeLessThan(260);
    expect(evaluateSegment(s, {}, "user_5")).toBe(evaluateSegment(s, {}, "user_5"));
  });
});

describe("hygieneReport", () => {
  it("flags bad names and missing description", () => {
    const snap = { ...SNAPSHOT, flags: [{ ...SNAPSHOT.flags[0]!, name: "NewCheckout", description: "" }, { ...SNAPSHOT.flags[1]!, description: "Dark theme" }] };
    const f = hygieneReport(snap, ws, { now: NOW });
    expect(f.every((x) => x.check === "hygiene")).toBe(true);
    expect(f.map((x) => x.message)).toEqual([
      expect.stringContaining("naming convention"),
      expect.stringContaining("no description"),
    ]);
  });

  it("reports an invalid namePattern once instead of throwing", () => {
    ws.config = DevkitConfigSchema.parse({ projectId: 1, conventions: { namePattern: "([", requireDescription: false } });
    const f = hygieneReport(SNAPSHOT, ws, { now: NOW });
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toContain("not a valid regular expression");
  });

  it("checks owner and age when configured, and respects the flags filter", () => {
    ws.config = DevkitConfigSchema.parse({ projectId: 1, conventions: { requireOwner: true, maxAgeDays: 200, requireDescription: false } });
    const f = hygieneReport(SNAPSHOT, ws, { now: NOW, flags: ["old_pricing"] });
    expect(f.map((x) => x.flag)).toEqual(["old_pricing", "old_pricing"]);
    expect(f.some((x) => x.message.includes("287 days"))).toBe(true);
  });
});

describe("incidentSuspects", () => {
  it("ranks recently changed flag near file first", () => {
    const snap = {
      ...SNAPSHOT,
      flags: [
        { ...SNAPSHOT.flags[0]!, states: { production: { ...SNAPSHOT.flags[0]!.states.production!, updatedAt: new Date(NOW.getTime() - 2 * 3_600_000).toISOString() } } },
        { ...SNAPSHOT.flags[1]!, states: { production: { ...SNAPSHOT.flags[1]!.states.production!, updatedAt: new Date(NOW.getTime() - 90 * 86_400_000).toISOString() } } },
      ],
    };
    const out = incidentSuspects(snap, [ref("new_checkout", "src/checkout/Cart.tsx"), ref("dark_mode", "src/checkout/Theme.tsx")], {
      files: ["src/checkout/Cart.tsx"], sinceHours: 24, now: NOW,
    });
    expect(out.map((s) => s.flag)).toEqual(["new_checkout", "dark_mode"]);
    expect(out[0]!.reasons.join(" ")).toMatch(/changed 2h ago/);
    expect(out[1]!.reasons.join(" ")).toMatch(/near the failing files/);
  });
});

describe("rolloutHealth", () => {
  const metric = (body: unknown, status = 200) => ({ urls: [] as string[], fetchImpl: undefined as unknown as typeof fetch, body, status });
  it("detects a breach and passes flag/env in the query", async () => {
    const m = metric({ on: { error_rate: 0.08 }, off: { error_rate: 0.01 } });
    const fetchImpl = (async (u: string) => { m.urls.push(u); return new Response(JSON.stringify(m.body), { status: m.status }); }) as typeof fetch;
    const r = await rolloutHealth({ metricUrl: "http://m.test/health", flag: "new_checkout", environment: "production", threshold: 0.02, fetchImpl });
    expect(r.breached).toBe(true);
    expect(r.delta).toBeCloseTo(0.07);
    expect(m.urls[0]).toContain("flag=new_checkout");
    expect(m.urls[0]).toContain("environment=production");
  });
  it("is not breached under threshold", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ on: { error_rate: 0.011 }, off: { error_rate: 0.01 } }))) as typeof fetch;
    expect((await rolloutHealth({ metricUrl: "http://m.test/h", flag: "f", environment: "e", threshold: 0.02, fetchImpl })).breached).toBe(false);
  });
});

const variant = (name: string, winProbability: number, ci: [number, number] = [0.01, 0.2]) => ({ name, users: 1000, conversions: 100, winProbability, lift: 0.1, ci });
const result = (over: Partial<ExperimentResult>): ExperimentResult => ({
  experiment: "checkout_test", flag: "new_checkout", primaryMetric: "conversion", srmWarning: false, updatedAt: NOW.toISOString(),
  variants: [variant("control", 0.03, [0, 0]), variant("new", 0.97)], ...over,
});

describe("experiments", () => {
  it("experimentReadout picks winner at 95%", () => {
    const r = experimentReadout(result({}));
    expect(r.verdict).toBe("winner");
    expect(r.winner).toBe("new");
  });
  it("experimentReadout does not crown the control", () => {
    const r = experimentReadout(result({ variants: [variant("control", 0.97, [0, 0]), variant("new", 0.03)] }));
    expect(r.verdict).toBe("no_difference");
    expect(r.winner).toBeUndefined();
    expect(r.summary).toMatch(/control/);
  });
  it("readExperimentResults tolerates malformed input", () => {
    const f = join(root, "flags.experiments.results.json");
    writeFileSync(f, "{not json");
    expect(readExperimentResults(ws)).toEqual([]);
    writeFileSync(f, JSON.stringify([result({}), { experiment: "bad" }]));
    expect(readExperimentResults(ws)).toHaveLength(1);
  });
  it("experimentReadout keeps running on SRM", () => {
    expect(experimentReadout(result({ srmWarning: true })).verdict).toBe("keep_running");
  });
  it("keeps running below 95% and reports no_difference for flat results", () => {
    expect(experimentReadout(result({ variants: [variant("control", 0.4, [0, 0]), variant("new", 0.6)] })).verdict).toBe("keep_running");
    expect(experimentReadout(result({ variants: [variant("control", 0.5, [0, 0]), variant("new", 0.5, [-0.01, 0.01])] })).verdict).toBe("no_difference");
  });
  it("readExperimentResults reads the configured file, [] when missing", () => {
    expect(readExperimentResults(ws)).toEqual([]);
    writeFileSync(join(root, "flags.experiments.results.json"), JSON.stringify([result({})]));
    expect(readExperimentResults(ws)).toHaveLength(1);
  });
});

describe("github", () => {
  it("repoFromRemote parses https and ssh", () => {
    expect(repoFromRemote("https://github.com/acme/app.git")).toBe("acme/app");
    expect(repoFromRemote("git@github.com:acme/app")).toBe("acme/app");
    expect(repoFromRemote("https://gitlab.com/a/b")).toBeUndefined();
  });
  it("listFeatureRequests maps issues and skips pull requests", async () => {
    let seen = "";
    const fetchImpl = (async (u: string, init?: RequestInit) => {
      seen = `${u} ${JSON.stringify(init?.headers)}`;
      return new Response(JSON.stringify([
        { number: 1, title: "Dark mode", body: null, html_url: "https://github.com/a/b/issues/1", created_at: "2026-11-01T00:00:00Z" },
        { number: 2, title: "PR", body: "x", html_url: "u", created_at: "t", pull_request: {} },
      ]));
    }) as typeof fetch;
    const out = await listFeatureRequests({ repo: "a/b", label: "feature", token: "tok", fetchImpl });
    expect(out).toEqual([{ number: 1, title: "Dark mode", body: "", url: "https://github.com/a/b/issues/1", createdAt: "2026-11-01T00:00:00Z" }]);
    expect(seen).toContain("repos/a/b/issues");
    expect(seen).toContain("labels=feature");
    expect(seen).toContain("Bearer tok");
  });
});

describe("whatsLive", () => {
  it("lists flags that are on per environment (git section skipped outside a repo)", async () => {
    const md = await whatsLive(SNAPSHOT, ws, { since: "7 days ago" });
    expect(md).toContain("## production");
    expect(md).toContain("- `dark_mode`: 100%");
    expect(md).not.toContain("`new_checkout`: 100%\n\n## ");
    expect(md).not.toContain("Merged commits");
  });
});
