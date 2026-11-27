import { describe, expect, it } from "vitest";
import { scanText, toConstName } from "../src/index.js";

describe("scanText", () => {
  it("finds string keys in flag calls with exact positions", () => {
    const src = `const a = 1;\nif (flagsmith.hasFeature('new_checkout')) {}\nisFeatureEnabled("dark_mode");`;
    const refs = scanText(src, "src/a.ts");
    expect(refs.map((r) => [r.key, r.line, r.column])).toEqual([
      ["new_checkout", 2, 26],
      ["dark_mode", 3, 18],
    ]);
    const first = refs[0]!;
    expect(src.split("\n")[1]!.slice(first.column, first.endColumn)).toBe("new_checkout");
  });

  it("supports python, template literals and useFlags arrays", () => {
    const src = 'is_feature_enabled("search_v2")\nget_feature_value(`price`)\nuseFlags(["a_flag", \'b_flag\'])';
    expect(scanText(src, "x.py").map((r) => r.key)).toEqual(["search_v2", "price", "a_flag", "b_flag"]);
  });

  it("ignores unrelated calls and non-literal arguments", () => {
    const src = "console.log('new_checkout'); hasFeature(name); myIsFeatureEnabled('x')";
    expect(scanText(src, "x.ts")).toEqual([]);
  });

  it("honours extra function names from config", () => {
    expect(scanText("ff('beta')", "x.ts", { functions: ["ff"] }).map((r) => r.key)).toEqual(["beta"]);
  });

  it("resolves generated-constant aliases to known keys", () => {
    const refs = scanText("if (on(FLAGS.NEW_CHECKOUT) || FLAGS.UNKNOWN)", "x.ts", { knownKeys: ["new_checkout"] });
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ key: "new_checkout", kind: "alias", column: 13 });
  });
});

describe("toConstName", () => {
  it("converts keys to UPPER_SNAKE", () => {
    expect(toConstName("new_checkout")).toBe("NEW_CHECKOUT");
    expect(toConstName("newCheckout.v2")).toBe("NEW_CHECKOUT_V2");
    expect(toConstName("2fa-login")).toBe("_2FA_LOGIN");
  });
});
