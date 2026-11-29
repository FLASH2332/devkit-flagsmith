import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DevkitConfigSchema, type Workspace } from "../src/index.js";
import type { LlmClient } from "../src/llm/client.js";
import { projectContext, proposeFeature } from "../src/agent/feature.js";
import { SNAPSHOT } from "./fixtures.js";

let ws: Workspace;

function file(path: string, text: string) {
  const full = join(ws.root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

beforeEach(() => {
  ws = {
    root: mkdtempSync(join(tmpdir(), "devkit-feature-ctx-")),
    config: DevkitConfigSchema.parse({ projectId: 1, scan: { include: ["src/**/*.{ts,tsx,py}"] } }),
    deps: { rules: [] },
    experiments: { experiments: [] },
    adminKey: "k",
    apiUrl: "http://flagsmith.test/api/v1",
  };
  file("src/App.tsx", 'import { isFeatureEnabled } from "./flags";\nimport React from "react";\n\nconst dark = isFeatureEnabled("dark_mode");\n');
  file("src/CheckoutPage.tsx", 'import { getValue, isFeatureEnabled } from "./flags";\nconst c = isFeatureEnabled("new_checkout");\n');
  file("src/search.py", "from flags import is_feature_enabled\n\nif is_feature_enabled(\"search_v2\"):\n    pass\n");
  file("src/plain.ts", "export const x = 1;\n");
  file("node_modules/lib/index.ts", 'isFeatureEnabled("not_ours");\n');
});
afterEach(() => rmSync(ws.root, { recursive: true, force: true }));

describe("projectContext", () => {
  it("lists source files, real flag checks and the imports that bring the flag functions in", async () => {
    const ctx = await projectContext(ws);
    expect(ctx.files).toEqual(["src/App.tsx", "src/CheckoutPage.tsx", "src/plain.ts", "src/search.py"]);
    expect(ctx.flagUsage.map((u) => u.file).sort()).toEqual(["src/App.tsx", "src/CheckoutPage.tsx", "src/search.py"]);
    expect(ctx.flagUsage.find((u) => u.file === "src/App.tsx")?.code).toBe('const dark = isFeatureEnabled("dark_mode");');
    expect(ctx.imports).toContain('import { isFeatureEnabled } from "./flags";');
    expect(ctx.imports).toContain("from flags import is_feature_enabled");
    expect(ctx.imports).not.toContain('import React from "react";');
  });

  it("returns an empty context for a workspace it cannot read", async () => {
    expect(await projectContext({ ...ws, root: join(ws.root, "missing") })).toEqual({ files: [], flagUsage: [], imports: [] });
  });
});

describe("proposeFeature", () => {
  it("sends the project context to the model and asks it to follow the project's conventions", async () => {
    const seen: { system: string; user: string }[] = [];
    const llm = {
      completeJson: async (system: string, user: string) => {
        seen.push({ system, user });
        return { flag: "express_pay", summary: "", rollout: [], skeleton: [], risks: [] };
      },
    } as unknown as LlmClient;
    await proposeFeature(ws, SNAPSHOT, llm, { title: "Express pay", body: "One click" });
    const project = JSON.parse(seen[0]!.user).project;
    expect(project.files).toContain("src/CheckoutPage.tsx");
    expect(project.imports).toContain('import { isFeatureEnabled } from "./flags";');
    expect(seen[0]!.system).toContain("check the flag exactly like");
  });
});
