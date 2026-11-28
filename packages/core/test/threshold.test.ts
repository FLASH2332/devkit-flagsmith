import { describe, expect, it } from "vitest";
import { evaluateThreshold, readMetric, validateRule } from "../src/index.js";

const rule = { offAbove: 5, onBelow: 2, samples: 3 };

describe("evaluateThreshold", () => {
  it("waits for enough readings", () => expect(evaluateThreshold([9, 9], rule, true).action).toBe("none"));
  it("ignores a single spike", () => expect(evaluateThreshold([1, 9, 1], rule, true).action).toBe("none"));
  it("disables after a sustained breach", () => {
    const d = evaluateThreshold([3, 6, 7, 8], rule, true, "error_rate");
    expect(d).toEqual({ action: "disable", reason: "error_rate > 5 for 3 readings (6, 7, 8)" });
  });
  it("does not suggest disabling a flag that is already off", () =>
    expect(evaluateThreshold([6, 7, 8], rule, false)).toMatchObject({ action: "none" }));
  it("suggests re-enabling when healthy and off", () => expect(evaluateThreshold([1, 0.5, 1.2], rule, false).action).toBe("enable"));
  it("does nothing when healthy and already on", () => expect(evaluateThreshold([1, 1, 1], rule, true).action).toBe("none"));
  it("works with a single sample", () => expect(evaluateThreshold([6], { offAbove: 5, samples: 1 }, true).action).toBe("disable"));
});

describe("validateRule", () => {
  it("rejects overlapping thresholds", () => expect(validateRule({ offAbove: 2, onBelow: 5 })).toContain("must be lower"));
  it("needs a threshold", () => expect(validateRule({})).toBeDefined());
  it("accepts a valid rule", () => expect(validateRule(rule)).toBeUndefined());
});

describe("readMetric", () => {
  const fake = (body: string) => (async () => new Response(body)) as typeof fetch;
  it("reads bare numbers and JSON paths", async () => {
    expect(await readMetric("http://x", "value", fake("4.5"))).toBe(4.5);
    expect(await readMetric("http://x", "m.error_rate", fake('{"m":{"error_rate":3}}'))).toBe(3);
    await expect(readMetric("http://x", "nope", fake("{}"))).rejects.toThrow("not a number");
  });
});
