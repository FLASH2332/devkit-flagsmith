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
  experiments: { experiments: [{ name: "exp", flags: ["new_checkout", "dark_mode"], status: "running", paths: [] }] },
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
