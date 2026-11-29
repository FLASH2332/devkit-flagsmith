import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { computeHealth, DevkitConfigSchema, type FlagRef, type FlagSnapshot } from "@flagsmith-devkit/core";
import type { FlagStore } from "../../src/state.js";

const commands = new Map<string, () => Promise<void>>();
const panel = { title: "", webview: { html: "", onDidReceiveMessage: vi.fn() }, onDidDispose: vi.fn(), reveal: vi.fn(), dispose: vi.fn() };
const errors: string[] = [];

vi.mock("vscode", () => ({
  ViewColumn: { Active: -1, Beside: -2 },
  commands: { registerCommand: (id: string, fn: () => Promise<void>) => (commands.set(id, fn), { dispose() {} }) },
  window: {
    createWebviewPanel: () => panel,
    showErrorMessage: (m: string) => errors.push(m),
    withProgress: (_options: unknown, task: () => unknown) => task(),
  },
  ProgressLocation: { Window: 10 },
  Disposable: { from: () => ({ dispose() {} }) },
}));

const state = (enabled: boolean) => ({ featureStateId: 1, enabled, value: null, updatedAt: null, segmentOverrides: 0, rolloutPercent: null });
const snapshot = {
  environments: [{ name: "staging" }, { name: "production" }],
  flags: [{ id: 1, name: "dark_mode", description: "", createdDate: "2026-01-01", owners: [], states: { staging: state(true), production: state(false) } }],
} as unknown as FlagSnapshot;
const refs = [{ key: "<img src=x>", file: "src/a.ts", line: 3, column: 0, endColumn: 1, snippet: "", kind: "call" }] as FlagRef[];

describe("report panel", () => {
  it("renders the reports with escaped text and clickable locations", async () => {
    const { registerReports } = await import("../../src/ui/reports.js");
    const ws = { root: mkdtempSync(`${tmpdir()}/devkit-report-`), config: DevkitConfigSchema.parse({ projectId: 1 }), deps: { rules: [] }, experiments: { experiments: [] } };
    const store = {
      ws,
      snapshot,
      refs,
      meta: new Map(),
      health: new Map(computeHealth(snapshot, refs, 90).map((h) => [h.flag, h])),
      envNames: ["staging", "production"],
      refresh: async () => {},
    } as unknown as FlagStore;
    registerReports(store);

    for (const [id, title] of [["check", "All checks"], ["stale", "Stale and missing flags"], ["health", "Flag health"], ["diffEnvironments", "Environment differences"]]) {
      await commands.get(`flagsmithDevkit.${id}`)!();
      expect(errors).toEqual([]);
      expect(panel.title).toBe(title);
      expect(panel.webview.html).toContain("dark_mode");
      expect(panel.webview.html).not.toContain("<img src=x>");
    }
    for (const [id, title, text] of [
      ["listExperiments", "Experiments", "No experiments"],
      ["suggest", "Metric suggestions", "watch.rules"],
      ["listPlans", "Agent changes", "No agent proposals"],
    ]) {
      await commands.get(`flagsmithDevkit.${id}`)!();
      expect(errors).toEqual([]);
      expect(panel.title).toBe(title);
      expect(panel.webview.html).toContain(text);
    }

    // Outside a git repository the risk review reports an error instead of looking clean.
    await commands.get("flagsmithDevkit.reviewChanges")!();
    expect(errors).toHaveLength(1);

    await commands.get("flagsmithDevkit.stale")!();
    expect(panel.webview.html).toContain('<a data-ref="0">src/a.ts:3</a>');
  });
});
