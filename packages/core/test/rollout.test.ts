import { describe, expect, it } from "vitest";
import { computeRollout, segmentPercent } from "../src/index.js";

const split = (value: string) => ({
  id: 1,
  name: "s",
  rules: [{ type: "ALL" as const, rules: [{ type: "ANY" as const, conditions: [{ operator: "PERCENTAGE_SPLIT", property: null, value }] }] }],
});

describe("segmentPercent", () => {
  it("reads pure percentage splits", () => expect(segmentPercent(split("25"))).toBe(25));
  it("returns null for trait-based segments", () => {
    const seg = { id: 2, name: "t", rules: [{ type: "ALL" as const, conditions: [{ operator: "EQUAL", property: "plan", value: "pro" }] }] };
    expect(segmentPercent(seg)).toBeNull();
  });
});

describe("computeRollout", () => {
  it("is 0 or 100 without overrides", () => {
    expect(computeRollout(false, [])).toBe(0);
    expect(computeRollout(true, [])).toBe(100);
  });
  it("adds a percentage split that turns the flag on", () => expect(computeRollout(false, [{ enabled: true, percent: 25 }])).toBe(25));
  it("subtracts a split that turns it off", () => expect(computeRollout(true, [{ enabled: false, percent: 10 }])).toBe(90));
  it("nests splits in the same direction", () =>
    expect(computeRollout(false, [{ enabled: true, percent: 25 }, { enabled: true, percent: 50 }])).toBe(50));
  it("is unknown with trait targeting", () => expect(computeRollout(false, [{ enabled: true, percent: null }])).toBeNull());
});
