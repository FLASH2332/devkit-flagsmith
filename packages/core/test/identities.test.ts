import { describe, expect, it } from "vitest";
import { FlagsmithClient, identityTraits } from "../src/index.js";

describe("identityTraits", () => {
  it("reads each value from its typed field", async () => {
    const rows = [
      { trait_key: "beta", value_type: "bool", boolean_value: false, string_value: null, integer_value: null },
      { trait_key: "plan", value_type: "unicode", string_value: "pro" },
      { trait_key: "age", value_type: "int", integer_value: 0, string_value: null },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify({ results: rows, next: null }), { status: 200 })) as typeof fetch;
    const client = new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl });
    expect(await identityTraits(client, "env", 1)).toEqual({ beta: false, plan: "pro", age: 0 });
  });
});
