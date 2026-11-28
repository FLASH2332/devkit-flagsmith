import { describe, expect, it } from "vitest";
import { guardRunningExperiments } from "../src/index.js";
import { ref } from "./fixtures.js";

const exp = (name: string, flags: string[], status: "running" | "done" = "running") => ({ name, flags, status, paths: [] as string[], components: [] as string[], routes: [] as string[], owner: "@alice" });

describe("guardRunningExperiments", () => {
  const base = { experiments: [exp("a", ["x"]), exp("b", ["y"]), exp("c", ["z"])] };

  it("errors when a running experiment's flags change", () => {
    const f = guardRunningExperiments({ base, head: { experiments: [exp("a", ["x", "w"]), exp("b", ["y"]), exp("c", ["z"])] }, changedFiles: [], footprint: {}, refs: [] });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "error" });
    expect(f[0]!.message).toContain("added w");
  });

  it("warns when the PR touches an experiment's files, and when one disappears", () => {
    const f = guardRunningExperiments({
      base,
      head: { experiments: [exp("a", ["x"]), exp("b", ["y"], "done")] },
      changedFiles: ["src/A.tsx", "src/other.ts"],
      footprint: { a: ["src/A.tsx"], b: ["src/A.tsx"] },
      refs: [ref("x", "src/A.tsx")],
    });
    expect(f.map((x) => [x.severity, x.message.slice(0, 30)])).toEqual([
      ["warning", "This PR changes src/A.tsx, use"],
      ["warning", 'Running experiment "c" was rem'],
    ]);
    expect(f[0]!.refs).toHaveLength(1);
  });

  it("does nothing without a base", () =>
    expect(guardRunningExperiments({ base: undefined, head: base, changedFiles: ["x"], footprint: {}, refs: [] })).toEqual([]));
});
