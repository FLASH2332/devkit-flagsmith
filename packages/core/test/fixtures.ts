import type { Flag, FlagSnapshot } from "../src/index.js";
import type { FlagRef } from "../src/index.js";

export const NOW = new Date("2026-11-27T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

function flag(id: number, name: string, age: number, on: Record<string, boolean>): Flag {
  const states: Flag["states"] = {};
  for (const [env, enabled] of Object.entries(on)) {
    states[env] = { featureStateId: id * 10, enabled, value: null, updatedAt: daysAgo(1), segmentOverrides: 0, rolloutPercent: enabled ? 100 : 0, segments: [] };
  }
  return { id, name, description: "", createdDate: daysAgo(age), owners: [], archived: false, states };
}

export const SNAPSHOT: FlagSnapshot = {
  fetchedAt: NOW.toISOString(),
  projectId: 1,
  environments: [
    { id: 1, name: "development", apiKey: "d" },
    { id: 2, name: "staging", apiKey: "s" },
    { id: 3, name: "production", apiKey: "p" },
  ],
  flags: [
    flag(1, "new_checkout", 142, { development: true, staging: true, production: false }),
    flag(2, "dark_mode", 120, { development: true, staging: true, production: true }),
    flag(3, "old_pricing", 287, { development: false, staging: false, production: false }),
    flag(4, "parent", 10, { development: true, staging: true, production: false }),
    flag(5, "child", 10, { development: true, staging: false, production: true }),
  ],
};

export const ref = (key: string, file = "src/a.ts", line = 1): FlagRef => ({
  key, file, line, column: 0, endColumn: key.length, snippet: "", kind: "call",
});
