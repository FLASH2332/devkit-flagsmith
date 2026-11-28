import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initFlags } from "../src/index.js";

const remote = [
  { feature: { name: "dark_mode" }, enabled: false, feature_state_value: null },
  { feature: { name: "button" }, enabled: true, feature_state_value: "green" },
];
const fetchImpl = (async () => new Response(JSON.stringify(remote))) as typeof fetch;

describe("initFlags", () => {
  it("resolves local file -> Flagsmith -> default", async () => {
    const root = mkdtempSync(join(tmpdir(), "sdk-"));
    writeFileSync(join(root, ".flagsmith-local.json"), JSON.stringify({ dark_mode: true }));
    const flags = await initFlags({ environmentKey: "k", root, fetchImpl });

    expect(flags.isFeatureEnabled("dark_mode")).toBe(true);
    expect(flags.source("dark_mode")).toBe("local");
    expect(flags.getValue("button")).toBe("green");
    expect(flags.source("button")).toBe("flagsmith");
    expect(flags.isFeatureEnabled("missing", true)).toBe(true);
    expect(flags.source("missing")).toBe("default");
  });

  it("ignores local overrides in production", async () => {
    const root = mkdtempSync(join(tmpdir(), "sdk-"));
    writeFileSync(join(root, ".flagsmith-local.json"), JSON.stringify({ dark_mode: true }));
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const flags = await initFlags({ environmentKey: "k", root, fetchImpl });
      expect(flags.isFeatureEnabled("dark_mode")).toBe(false);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

import { mockFlags } from "../src/index.js";
describe("mockFlags", () => {
  it("serves fixed values without network", () => {
    const flags = mockFlags({ a: true, b: false, color: "green" });
    expect([flags.isFeatureEnabled("a"), flags.isFeatureEnabled("b"), flags.isFeatureEnabled("color"), flags.isFeatureEnabled("x")]).toEqual([true, false, true, false]);
    expect(flags.getValue("color")).toBe("green");
    expect(flags.getValue("a", "d")).toBe("d");
  });
});
