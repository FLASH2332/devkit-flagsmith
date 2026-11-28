import { describe, expect, it } from "vitest";
import { checkDependencies, computeHealth, diffEnvironments, findStale } from "../src/index.js";
import { NOW, ref, SNAPSHOT } from "./fixtures.js";

const refs = [ref("new_checkout"), ref("dark_mode", "src/b.ts"), ref("new_chekout", "src/c.ts"), ref("parent"), ref("child")];

describe("findStale", () => {
  const findings = findStale(SNAPSHOT, refs, { maxAgeDays: 90, now: NOW });
  const by = (check: string) => findings.filter((f) => f.check === check).map((f) => f.flag);

  it("flags typos as missing, with a suggestion", () => {
    expect(by("missing")).toEqual(["new_chekout"]);
    expect(findings.find((f) => f.check === "missing")).toMatchObject({ suggestion: "new_checkout" });
    expect(findings.find((f) => f.check === "missing")!.message).toContain(`Did you mean "new_checkout"?`);
  });
  it("flags unreferenced flags as unused", () => expect(by("unused")).toEqual(["old_pricing"]));
  it("flags old, uniform flags as stale", () => expect(by("stale")).toEqual(["dark_mode"]));
});

describe("diffEnvironments", () => {
  it("lists only flags that differ", () => {
    const rows = diffEnvironments(SNAPSHOT, ["staging", "production"]);
    expect(rows.map((r) => r.flag)).toEqual(["new_checkout", "parent", "child"]);
    expect(rows[0]!.values).toEqual({ staging: "on", production: "off" });
  });
});

describe("checkDependencies", () => {
  it("reports a child on where the parent is off", () => {
    const { violations } = checkDependencies(SNAPSHOT, { rules: [{ child: "child", requires: ["parent"] }] });
    expect(violations).toEqual([{ child: "child", parent: "parent", environment: "production" }]);
  });
});

describe("computeHealth", () => {
  const health = Object.fromEntries(computeHealth(SNAPSHOT, refs, 90, NOW).map((h) => [h.flag, h]));
  it("marks unreferenced, off-everywhere flags dead", () => expect(health.old_pricing!.verdict).toBe("dead"));
  it("marks old flags as stale candidates", () => expect(health.new_checkout!.verdict).toBe("stale-candidate"));
  it("marks young referenced flags active", () => expect(health.parent).toMatchObject({ verdict: "active", refCount: 1, envsOn: ["development", "staging"] }));
});

import { suggestKeys } from "../src/index.js";
describe("suggestKeys", () => {
  it("suggests the closest key for a typo", () => {
    expect(suggestKeys("new_chekout", ["new_checkout", "dark_mode", "old_pricing"])).toEqual(["new_checkout"]);
    expect(suggestKeys("totally_different", ["new_checkout"])).toEqual([]);
  });
});

import { envDiffFindings } from "../src/index.js";
describe("envDiffFindings", () => {
  it("mentions a partial rollout in the target environment", () => {
    const snap = structuredClone(SNAPSHOT);
    const prod = snap.flags.find((f) => f.name === "new_checkout")!.states.production!;
    Object.assign(prod, { segmentOverrides: 1, rolloutPercent: 25 });
    const f = envDiffFindings(snap, "staging", "production").find((x) => x.flag === "new_checkout")!;
    expect(f.message).toBe('"new_checkout" is on in staging but off in production (25% rollout).');
  });
});
