import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DevkitConfigSchema, generateTestFile, planFlagTests, testTargets, writeFlagTests, type Workspace } from "../src/index.js";
import { ref, SNAPSHOT } from "./fixtures.js";

const exp = (name: string, flags: string[], layer?: string) => ({
  name, flags, status: "running" as const, paths: [] as string[], components: [] as string[], routes: [] as string[], ...(layer ? { layer } : {}),
});

function ws(root: string, experiments = [exp("ea", ["parent"], "L"), exp("eb", ["dark_mode"], "L")]): Workspace {
  return {
    root,
    config: DevkitConfigSchema.parse({ projectId: 1 }),
    deps: { rules: [{ child: "child", requires: ["parent"] }] },
    experiments: { experiments },
    adminKey: "k",
    apiUrl: "http://x/api/v1",
  };
}
const refs = [ref("child", "src/A.tsx", 3), ref("parent", "src/A.tsx", 9), ref("dark_mode", "src/B.tsx", 1)];
const collisions = { experiments: ["ea", "eb"], footprint: {}, surfaces: {}, layers: { ea: "L", eb: "L" }, findings: [], collisions: [{ a: "ea", b: "eb", files: ["src/A.tsx"], components: [], routes: [], layer: "L" }] };

describe("testTargets / planFlagTests", () => {
  it("includes a flag's parents and marks the dependency violation impossible", () => {
    const [target] = testTargets(ws("."), SNAPSHOT, refs, collisions, { key: "child" });
    expect(target!.flags).toEqual(["child", "parent"]);
    const plan = planFlagTests(ws("."), refs, target!);
    expect(plan.combos).toHaveLength(4);
    expect(plan.combos.filter((c) => c.impossible)).toHaveLength(1);
    expect(plan.file).toBe("src/__flags__/child.flags.test.ts");
    expect(plan.paths.map((p) => p.line)).toEqual([3, 9]);
  });

  it("tests a whole collision group and respects layers", () => {
    const [target] = testTargets(ws("."), SNAPSHOT, refs, collisions, { experiment: "ea" });
    expect(target!.flags).toEqual(["parent", "dark_mode"]);
    const plan = planFlagTests(ws("."), refs, target!);
    expect(plan.combos.find((c) => c.values.parent && c.values.dark_mode)!.impossible).toContain("same layer");
  });

  it("generates a test file that type-checks", () => {
    const [target] = testTargets(ws("."), SNAPSHOT, refs, collisions, { key: "child" });
    const src = generateTestFile(planFlagTests(ws("."), refs, target!), { framework: "vitest", sdkImport: "sdk" });
    expect(src).toContain('it.skip("child on, parent off (impossible: child requires parent (flags.deps.yaml))"');
    expect(src).toContain("it.todo(\"src/A.tsx:3 behaves correctly in all 3 combinations\")");
    const dir = mkdtempSync(join(tmpdir(), "devkit-tg-"));
    writeFileSync(join(dir, "gen.test.ts"), src);
    writeFileSync(join(dir, "stubs.d.ts"), 'declare module "vitest" { export const describe: any, expect: any, it: any; }\ndeclare module "sdk" { export function mockFlags(v: Record<string, unknown>): { isFeatureEnabled(k: string): boolean }; }');
    const program = ts.createProgram([join(dir, "gen.test.ts"), join(dir, "stubs.d.ts")], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"], module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });
    expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
  });
});

describe("writeFlagTests", () => {
  it("writes, detects unchanged, and keeps edited files unless forced", () => {
    const root = mkdtempSync(join(tmpdir(), "devkit-tg-"));
    const [target] = testTargets(ws(root), SNAPSHOT, refs, collisions, { key: "child" });
    const plans = [planFlagTests(ws(root), refs, target!)];
    const opts = { framework: "vitest" as const, sdkImport: "sdk" };
    expect(writeFlagTests(root, plans, { ...opts, check: true })[0]!.status).toBe("missing");
    expect(writeFlagTests(root, plans, opts)[0]!.status).toBe("written");
    expect(writeFlagTests(root, plans, opts)[0]!.status).toBe("unchanged");
    const path = join(root, plans[0]!.file);
    writeFileSync(path, readFileSync(path, "utf8").replace("// Pass `flags`", "// my edit"));
    expect(writeFlagTests(root, plans, opts)[0]!.status).toBe("kept-edited");
    expect(readFileSync(path, "utf8")).toContain("// my edit");
    expect(writeFlagTests(root, plans, { ...opts, force: true })[0]!.status).toBe("written");
  });
});
