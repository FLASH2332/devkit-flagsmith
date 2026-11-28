import { describe, expect, it } from "vitest";
import { detectCollisions, previewCombinations, routeForFile, scanText } from "../src/index.js";
import { SNAPSHOT } from "./fixtures.js";

const exp = (name: string, flags: string[], extra: Record<string, unknown> = {}) => ({
  name,
  flags,
  status: "running" as const,
  paths: [] as string[],
  components: [] as string[],
  routes: [] as string[],
  ...extra,
});

describe("routeForFile", () => {
  it("maps app/ and pages/ files to routes", () => {
    expect(routeForFile("src/app/checkout/page.tsx")).toBe("/checkout");
    expect(routeForFile("app/(shop)/cart/page.tsx")).toBe("/cart");
    expect(routeForFile("pages/index.tsx")).toBe("/");
    expect(routeForFile("pages/blog/[slug].tsx")).toBe("/blog/[slug]");
    expect(routeForFile("src/components/Button.tsx")).toBeUndefined();
  });
});

describe("component inference", () => {
  it("records the enclosing component", () => {
    const src = "export function CheckoutPage() {\n  const a = isFeatureEnabled('x');\n}\nconst Header = () => hasFeature('y');";
    expect(scanText(src, "a.tsx").map((r) => [r.key, r.component])).toEqual([
      ["x", "CheckoutPage"],
      ["y", "Header"],
    ]);
  });
});

describe("detectCollisions", () => {
  const refs = [
    ...scanText("export function Cart() { isFeatureEnabled('a'); }", "src/Cart.tsx"),
    ...scanText("export function Cart() { isFeatureEnabled('b'); }", "src/other/Cart.tsx"),
  ];

  it("finds collisions through a shared component in different files", async () => {
    const r = await detectCollisions(".", { experiments: [exp("ea", ["a"]), exp("eb", ["b"])] }, refs);
    expect(r.collisions).toEqual([{ a: "ea", b: "eb", files: [], components: ["Cart"], routes: [] }]);
    expect(r.findings[0]!.severity).toBe("error");
  });

  it("finds collisions through declared routes", async () => {
    const r = await detectCollisions(
      ".",
      { experiments: [exp("ea", ["zz"], { routes: ["/checkout"] }), exp("eb", ["yy"], { routes: ["/checkout"] })] },
      [],
    );
    expect(r.collisions[0]!.routes).toEqual(["/checkout"]);
  });

  it("downgrades collisions inside one layer to info", async () => {
    const r = await detectCollisions(".", { experiments: [exp("ea", ["a"], { layer: "cart" }), exp("eb", ["b"], { layer: "cart" })] }, refs);
    expect(r.collisions[0]!.layer).toBe("cart");
    expect(r.findings[0]!.severity).toBe("info");
  });
});

describe("previewCombinations", () => {
  // fixtures — parent: dev on, staging on, prod off. child: dev on, staging off, prod on.
  it("multiplies independent rollouts", () => {
    const p = previewCombinations(SNAPSHOT, { experiments: [exp("ea", ["parent"]), exp("eb", ["child"])] }, ["ea", "eb"], ["development", "staging"]);
    const row = (on: string[]) => p.rows.find((r) => r.on.join() === on.join())!.percent;
    expect(row(["child", "parent"])).toEqual({ development: 100, staging: 0 });
    expect(row(["parent"])).toEqual({ development: 0, staging: 100 });
  });

  it("never combines experiments from one layer", () => {
    const p = previewCombinations(
      SNAPSHOT,
      { experiments: [exp("ea", ["parent"], { layer: "L" }), exp("eb", ["child"], { layer: "L" })] },
      ["ea", "eb"],
      ["development"],
    );
    expect(p.rows.find((r) => r.on.length === 2)).toBeUndefined();
    expect(p.rows.map((r) => [r.on.join(), r.percent.development])).toEqual([
      ["child", 50],
      ["parent", 50],
    ]);
  });
});
