import * as vscode from "vscode";
import {
  createFlag,
  dashboardFlagUrl,
  detectCollisions,
  ensureGitignored,
  parseOverrideValue,
  planFlagTests,
  runCodegen,
  testTargets,
  writeFlagTests,
  setFlagEnabled,
  setLocalOverride,
  unsetLocalOverride,
} from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";
import { showOverlap } from "../ui/overlap-webview.js";

async function pickFlag(store: FlagStore, placeHolder: string): Promise<string | undefined> {
  const items = (store.snapshot?.flags ?? []).map((f) => {
    const state = f.states[store.env];
    const refs = store.health.get(f.name)?.refCount ?? 0;
    return {
      label: `$(flag) ${f.name}`,
      key: f.name,
      description: `${state ? (state.enabled ? "on" : "off") : "—"} in ${store.env} · ${refs} ref${refs === 1 ? "" : "s"}`,
      detail: f.description || undefined,
    };
  });
  const picked = await vscode.window.showQuickPick(items, { placeHolder, matchOnDescription: true, matchOnDetail: true });
  return picked?.key;
}

async function regenerate(store: FlagStore, quiet = false): Promise<void> {
  if (!store.ws?.config.codegen.typescript && !store.ws?.config.codegen.python) return;
  const summary = runCodegen(store.ws, store.snapshot!, store.refs);
  const written = summary.results.filter((r) => r.status === "written").map((r) => r.file);
  if (!quiet || written.length) {
    void vscode.window.setStatusBarMessage(`$(check) Flagsmith types: ${written.length ? `updated ${written.join(", ")}` : "up to date"}`, 4000);
  }
}

export function registerCommands(store: FlagStore): vscode.Disposable {
  const reg = (id: string, fn: (...args: any[]) => unknown) =>
    vscode.commands.registerCommand(`flagsmithDevkit.${id}`, async (...args: any[]) => {
      try {
        return await fn(...args);
      } catch (err) {
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
      }
    });

  return vscode.Disposable.from(
    reg("refresh", async () => {
      await store.refresh();
      void vscode.window.setStatusBarMessage("$(check) Flagsmith flags refreshed", 3000);
    }),

    reg("switchEnvironment", async () => {
      const picked = await vscode.window.showQuickPick(
        store.envNames.map((name) => ({ label: name, description: name === store.env ? "current" : undefined })),
        { placeHolder: "Environment for hovers, CodeLens and diagnostics" },
      );
      if (picked) await store.setEnv(picked.label);
    }),

    // Feature 4: toggle a flag in an environment.
    reg("toggleFlag", async (key?: string, envName?: string) => {
      key ??= await pickFlag(store, "Flag to toggle");
      if (!key) return;
      const env = store.environment(envName ?? store.env);
      const flag = store.flag(key);
      const state = flag?.states[env?.name ?? ""];
      if (!env || !flag || !state) throw new Error(`No state for ${key} in ${envName ?? store.env}.`);
      const next = !state.enabled;
      if (env.name.toLowerCase().startsWith("prod")) {
        const ok = await vscode.window.showWarningMessage(`Turn ${key} ${next ? "ON" : "OFF"} in ${env.name}?`, { modal: true }, "Yes");
        if (ok !== "Yes") return;
      }
      await setFlagEnabled(store.api, env.apiKey, state.featureStateId, next);
      await store.refresh({ scan: false });
      void vscode.window.setStatusBarMessage(`$(flag) ${key} is now ${next ? "on" : "off"} in ${env.name}`, 4000);
    }),

    // Feature 5: create a flag (off), then regenerate types.
    reg("createFlag", async (key?: string) => {
      key ??= await vscode.window.showInputBox({ prompt: "New flag key", validateInput: (v) => (/^[A-Za-z0-9_.-]+$/.test(v) ? null : "Letters, digits, _ . - only") });
      if (!key || !store.ws) return;
      const description = await vscode.window.showInputBox({ prompt: `Description for ${key} (optional)` });
      if (description === undefined) return;
      await createFlag(store.api, store.ws.config.projectId, key, description || undefined);
      await store.refresh();
      await regenerate(store, true);
      void vscode.window.showInformationMessage(`Created "${key}" in Flagsmith (off in every environment).`);
    }),

    reg("regenerateTypes", async () => {
      await store.refresh();
      await regenerate(store);
    }),

    // Feature 12: search palette.
    reg("searchFlags", async () => {
      const key = await pickFlag(store, "Search Flagsmith flags");
      if (!key) return;
      const flag = store.flag(key)!;
      const env = store.environment();
      const action = await vscode.window.showQuickPick(
        [
          { label: "$(references) Go to usages", id: "usages" },
          { label: `$(sync) Toggle in ${store.env}`, id: "toggle" },
          { label: "$(beaker) Override locally", id: "local" },
          { label: "$(link-external) Open in Flagsmith", id: "open" },
          { label: "$(copy) Copy key", id: "copy" },
        ],
        { placeHolder: key },
      );
      switch (action?.id) {
        case "usages":
          return vscode.commands.executeCommand("flagsmithDevkit.findUsages", key);
        case "toggle":
          return vscode.commands.executeCommand("flagsmithDevkit.toggleFlag", key, store.env);
        case "local":
          return vscode.commands.executeCommand("flagsmithDevkit.setLocalOverride", key);
        case "open":
          return vscode.env.openExternal(vscode.Uri.parse(dashboardFlagUrl(store.ws!, env?.apiKey, flag.id)));
        case "copy":
          return vscode.env.clipboard.writeText(key);
      }
    }),

    reg("findUsages", async (key?: string) => {
      key ??= await pickFlag(store, "Find usages of flag");
      if (!key) return;
      const refs = store.refs.filter((r) => r.key === key);
      if (!refs.length) return vscode.window.showInformationMessage(`No code references to "${key}".`);
      if (refs.length === 1) {
        return vscode.window.showTextDocument(store.refUri(refs[0]!), { selection: store.refRange(refs[0]!) });
      }
      const locations = refs.map((r) => new vscode.Location(store.refUri(r), store.refRange(r)));
      const editor = vscode.window.activeTextEditor;
      return vscode.commands.executeCommand(
        "editor.action.peekLocations",
        editor?.document.uri ?? locations[0]!.uri,
        editor?.selection.active ?? locations[0]!.range.start,
        locations,
        "peek",
      );
    }),

    // Feature N2: local overrides.
    reg("setLocalOverride", async (key?: string, value?: string) => {
      if (!store.ws) return;
      key ??= await pickFlag(store, "Flag to override locally");
      if (!key) return;
      if (value === undefined) {
        const picked = await vscode.window.showQuickPick(["true", "false", "Custom value…"], { placeHolder: `Local value for ${key}` });
        if (!picked) return;
        value = picked === "Custom value…" ? await vscode.window.showInputBox({ prompt: `Value for ${key}` }) : picked;
        if (value === undefined) return;
      }
      ensureGitignored(store.ws.root);
      setLocalOverride(store.ws.root, key, parseOverrideValue(value));
      store.reloadLocal();
    }),

    reg("manageLocalOverrides", async () => {
      if (!store.ws) return;
      const entries = Object.entries(store.local);
      const picked = await vscode.window.showQuickPick(
        [
          { label: "$(add) Add override…", id: "add" },
          ...(entries.length ? [{ label: "$(trash) Clear all overrides", id: "clear" }] : []),
          ...entries.map(([k, v]) => ({ label: `$(close) ${k}`, description: `= ${JSON.stringify(v)} (click to remove)`, id: k })),
        ],
        { placeHolder: entries.length ? `${entries.length} local override(s) in .flagsmith-local.json` : "No local overrides" },
      );
      if (!picked) return;
      if (picked.id === "add") return vscode.commands.executeCommand("flagsmithDevkit.setLocalOverride");
      unsetLocalOverride(store.ws.root, picked.id === "clear" ? undefined : picked.id);
      store.reloadLocal();
    }),

    reg("showOverlap", () => showOverlap(store)),

    // Test generation: every flag combination for each code path.
    reg("generateTests", async (key?: string, experiment?: string) => {
      if (!store.ws || !store.snapshot) return;
      if (!key && !experiment) {
        const picked = await vscode.window.showQuickPick(
          [
            ...store.ws.experiments.experiments
              .filter((e) => e.status !== "done")
              .map((e) => ({ label: `$(beaker) ${e.name}`, description: `experiment · ${e.flags.join(", ")}`, experiment: e.name, key: undefined as string | undefined })),
            ...store.keys().map((k) => ({ label: `$(flag) ${k}`, description: "flag", key: k, experiment: undefined as string | undefined })),
          ],
          { placeHolder: "Generate tests for a flag or an experiment" },
        );
        if (!picked) return;
        key = picked.key;
        experiment = picked.experiment;
      }
      const collisions = await detectCollisions(store.ws.root, store.ws.experiments, store.refs);
      const plans = testTargets(store.ws, store.snapshot, store.refs, collisions, { key, experiment }).map((t) =>
        planFlagTests(store.ws!, store.refs, t),
      );
      const [result] = writeFlagTests(store.ws.root, plans, {
        framework: store.ws.config.testgen.framework,
        sdkImport: store.ws.config.testgen.sdkImport,
      });
      if (!result) return;
      const plan = plans[0]!;
      const possible = plan.combos.filter((c) => !c.impossible).length;
      const note =
        result.status === "kept-edited"
          ? "kept your edited file (run `devkit testgen --force` to regenerate)"
          : `${possible} combinations × ${plan.paths.length} code paths`;
      void vscode.window.setStatusBarMessage(`$(beaker) ${result.file}: ${note}`, 5000);
      await vscode.window.showTextDocument(vscode.Uri.file(`${store.ws.root}/${result.file}`));
    }),

    reg("openInDashboard", async (key?: string) => {
      if (!store.ws) return;
      const flag = key ? store.flag(key) : undefined;
      await vscode.env.openExternal(vscode.Uri.parse(dashboardFlagUrl(store.ws, store.environment()?.apiKey, flag?.id)));
    }),
  );
}
