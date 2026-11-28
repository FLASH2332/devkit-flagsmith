import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { buildCodegenInput, generatePython, generateTypeScript, parseOverrideValue, readLocalOverrides, setLocalOverride, unsetLocalOverride } from "../src/index.js";
import { ref, SNAPSHOT } from "./fixtures.js";

const input = buildCodegenInput(SNAPSHOT, [ref("new_checkout"), ref("dark_mode"), ref("parent"), ref("child")], {
  constName: "FLAGS",
  maxAgeDays: 90,
  deps: { rules: [{ child: "child", requires: ["parent"] }] },
  experiments: { experiments: [{ name: "exp", flags: ["new_checkout", "dark_mode"], status: "running", paths: [], components: [], routes: [] }] },
});

describe("generateTypeScript", () => {
  const code = generateTypeScript(input);
  it("emits constants and deprecates unhealthy flags", () => {
    expect(code).toContain('NEW_CHECKOUT: "new_checkout"');
    expect(code).toMatch(/@deprecated dead[^\n]*\n\s+\*\/\n\s+OLD_PRICING/);
    expect(code).toContain('"child": ["parent"]');
  });
  it("produces code that type-checks", () => {
    const dir = mkdtempSync(join(tmpdir(), "devkit-"));
    const file = join(dir, "flags.generated.ts");
    writeFileSync(file, code);
    const program = ts.createProgram([file], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"] });
    const diags = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(diags).toEqual([]);
  });
});

describe("generatePython", () => {
  it("emits a Flags class", () => {
    const code = generatePython(input);
    expect(code).toContain("class Flags:");
    expect(code).toContain('    DARK_MODE: Final = "dark_mode"');
  });
});

describe("local overrides", () => {
  it("sets and unsets values", () => {
    const dir = mkdtempSync(join(tmpdir(), "devkit-"));
    setLocalOverride(dir, "dark_mode", parseOverrideValue("true"));
    setLocalOverride(dir, "price", parseOverrideValue("9.5"));
    expect(readLocalOverrides(dir)).toEqual({ dark_mode: true, price: 9.5 });
    unsetLocalOverride(dir, "price");
    expect(readLocalOverrides(dir)).toEqual({ dark_mode: true });
  });
});

describe("layerTraits (generated)", () => {
  it("assigns each identity to exactly one experiment per layer, deterministically", () => {
    const layered = buildCodegenInput(SNAPSHOT, [], {
      constName: "FLAGS",
      maxAgeDays: 90,
      deps: { rules: [] },
      experiments: {
        experiments: [
          { name: "ea", flags: ["parent"], status: "running", paths: [], components: [], routes: [], layer: "L" },
          { name: "eb", flags: ["child"], status: "running", paths: [], components: [], routes: [], layer: "L" },
        ],
      },
    });
    const js = ts.transpileModule(generateTypeScript(layered), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const mod: { exports: Record<string, any> } = { exports: {} };
    new Function("module", "exports", js)(mod, mod.exports);
    const { layerTraits } = mod.exports;
    const counts = { ea: 0, eb: 0 } as Record<string, number>;
    for (let i = 0; i < 1000; i++) counts[layerTraits(`user-${i}`).layer_L] = (counts[layerTraits(`user-${i}`).layer_L] ?? 0) + 1;
    expect(counts.ea! + counts.eb!).toBe(1000);
    expect(counts.ea).toBeGreaterThan(400);
    expect(counts.eb).toBeGreaterThan(400);
    expect(layerTraits("alice")).toEqual(layerTraits("alice"));
  });
});
