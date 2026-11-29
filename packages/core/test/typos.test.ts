import { describe, expect, it } from "vitest";
import { findTypos, INIT_DESCRIPTION } from "../src/index.js";

const flag = (name: string, description = "", enabled = false) => ({ name, description, states: { dev: { enabled } } });

describe("findTypos", () => {
  const flags = [flag("new_checkout"), flag("search_v1"), flag("search_v2")];

  it("reports a missing key with its closest flag", () => {
    expect(findTypos(flags, ["new_chekout", "totally_else"])).toEqual([{ key: "new_chekout", suggestions: ["new_checkout"], exists: false }]);
  });

  it("reports a typo that init already created, but not hand-made lookalikes", () => {
    const all = [...flags, flag("new_chekout", INIT_DESCRIPTION)];
    expect(findTypos(all, ["new_chekout", "search_v2"])).toEqual([{ key: "new_chekout", suggestions: ["new_checkout"], exists: true }]);
    expect(findTypos([...flags, flag("new_chekout", INIT_DESCRIPTION, true)], ["new_chekout"])).toEqual([]);
  });
});
