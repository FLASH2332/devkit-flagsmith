import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  addEnvValues,
  addGitignoreEntries,
  addPackageScript,
  buildProjectConfig,
  detectCodegen,
  DevkitConfigSchema,
  missingFlagKeys,
  parseFlagMembers,
  planTouchesProtected,
  renderWorkflow,
  scanText,
  type Workspace,
} from "../src/index.js";

describe("enum and constant members", () => {
  const known = new Set(["major_project_replace_file", "PERMIT_CONDITION_SEARCH"]);

  it("resolves members whose names differ from the key", () => {
    const members = parseFlagMembers(
      `export enum Feature {\n  // note\n  DOCUMENTS_REPLACE_FILE = "major_project_replace_file",\n  NEW_ONE = "not_yet_created",\n}`,
      known,
    );
    const refs = scanText(`if (isFeatureEnabled(Feature.DOCUMENTS_REPLACE_FILE) || isFeatureEnabled(Feature.NEW_ONE)) {}`, "a.ts", { members });
    expect(refs.map((r) => r.key)).toEqual(["major_project_replace_file", "not_yet_created"]);
  });

  it("reads const objects and Python enums", () => {
    expect(parseFlagMembers(`const Perms = { search: "PERMIT_CONDITION_SEARCH" } as const;`, known).get("Perms.search")).toBe("PERMIT_CONDITION_SEARCH");
    const py = `class Feature(str, Enum):\n    REPLACE = "major_project_replace_file"\n`;
    expect(parseFlagMembers(py, known).get("Feature.REPLACE")).toBe("major_project_replace_file");
  });

  it("ignores unrelated constants", () => {
    expect(parseFlagMembers(`const Colors = { red: "ff0000" };`, known).size).toBe(0);
  });
});

describe("project setup", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "devkit-setup-"));

  it("adds only missing gitignore entries, .env keys and scripts", () => {
    const root = dir();
    writeFileSync(join(root, ".gitignore"), ".env\n");
    expect(addGitignoreEntries(root, [".env", ".mcp.json"])).toEqual([".mcp.json"]);
    expect(addGitignoreEntries(root, [".env", ".mcp.json"])).toEqual([]);
    writeFileSync(join(root, ".env"), "FLAGSMITH_ADMIN_KEY=keep");
    expect(addEnvValues(root, { FLAGSMITH_ADMIN_KEY: "other", FLAGSMITH_API_URL: "u" })).toEqual(["FLAGSMITH_API_URL"]);
    expect(readFileSync(join(root, ".env"), "utf8")).toBe("FLAGSMITH_ADMIN_KEY=keep\nFLAGSMITH_API_URL=u\n");
    writeFileSync(join(root, "package.json"), '{"name":"x"}');
    expect(addPackageScript(root, "devkit", "node cli.js")).toBe(true);
    expect(addPackageScript(root, "devkit", "other")).toBe(false);
  });

  it("builds a valid config that protects Production whatever its case", () => {
    const config = DevkitConfigSchema.parse(
      buildProjectConfig({ apiUrl: "http://localhost:8000/api/v1", projectId: 2, environments: ["Development", "Production"] }),
    );
    expect(config.protectedEnvironments).toEqual(["Production"]);
    const ws = { config: { ...config, protectedEnvironments: ["production"] } } as Workspace;
    expect(planTouchesProtected(ws, { actions: [{ type: "toggle", flag: "a", environment: "Production", enabled: true }] })).toEqual(["Production"]);
  });

  it("picks a codegen output without overwriting a hand-written file", () => {
    const root = dir();
    expect(detectCodegen(root)).toBeUndefined();
    writeFileSync(join(root, "requirements.txt"), "");
    expect(detectCodegen(root)).toEqual({ python: "flags_generated.py" });
    writeFileSync(join(root, "tsconfig.json"), "{}");
    expect(detectCodegen(root)).toEqual({ typescript: "flags.generated.ts" });
    writeFileSync(join(root, "flags.generated.ts"), "// mine");
    expect(detectCodegen(root)).toBeUndefined();
  });

  it("lists missing flags once", () => {
    const ref = { key: "new_x", file: "a.ts", line: 1 } as never;
    expect(missingFlagKeys([ref, ref], [])).toEqual([{ key: "new_x", count: 2, file: "a.ts", line: 1 }]);
  });

  it("renders a parsable workflow", () => {
    const wf = parse(renderWorkflow({ ref: "main", workingDirectory: "app" }));
    expect(Object.keys(wf.jobs)).toEqual(["review", "flag-command", "feature-issue", "stale-cleanup"]);
    expect(wf.jobs.review.steps[0].with["fetch-depth"]).toBe(0);
    expect(wf.jobs.review.steps[1].uses).toBe("FLASH2332/devkit-flagsmith/packages/action@main");
  });
});
