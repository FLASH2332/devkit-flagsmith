import { describe, expect, it } from "vitest";
import { FlagsmithClient, upsertSegmentOverride } from "../src/index.js";

/** Records the body of every write; the override already exists as feature state 9. */
function fakeClient() {
  const writes: unknown[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") writes.push(JSON.parse(String(init.body)));
    const body = String(url).includes("/feature-segments/?")
      ? [{ id: 4, segment: 2, priority: 0 }]
      : String(url).includes("/featurestates/?")
        ? [{ id: 9, feature: 1, feature_segment: 4 }]
        : {};
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { client: new FlagsmithClient({ apiUrl: "http://flagsmith.test/api/v1", adminKey: "k", fetchImpl }), writes };
}

describe("upsertSegmentOverride", () => {
  const base = { environmentId: 1, featureId: 1, segmentId: 2, enabled: true };
  const sent = { enabled: true, feature: 1, environment: 1, feature_segment: 4 };

  it("sends values as the typed object the API expects", async () => {
    const { client, writes } = fakeClient();
    for (const value of ["beta", 3, false, 1.5]) await upsertSegmentOverride(client, { ...base, value });
    expect(writes).toEqual([
      { ...sent, feature_state_value: { type: "unicode", string_value: "beta" } },
      { ...sent, feature_state_value: { type: "int", integer_value: 3 } },
      { ...sent, feature_state_value: { type: "bool", boolean_value: false } },
      { ...sent, feature_state_value: { type: "unicode", string_value: "1.5" } },
    ]);
  });

  it("leaves the value alone when none is given", async () => {
    const { client, writes } = fakeClient();
    await upsertSegmentOverride(client, base);
    expect(writes).toEqual([sent]);
  });
});
