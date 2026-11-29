import * as vscode from "vscode";
import {
  addExperiment,
  createFlag,
  dashboardFlagUrl,
  detectCollisions,
  ensureGitignored,
  parseOverrideValue,
  planFlagTests,
  previewNewExperiment,
  runCodegen,
  setFlagEnabled,
  setLocalOverride,
  syncExperiments,
  testTargets,
  unsetLocalOverride,
  writeFlagTests,
  type NewExperiment,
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

type Target = string | { flag?: { name: string }; env?: string } | undefined;
const keyOf = (t: Target) => (typeof t === "string" ? t : t?.flag?.name);

async function regenerate(store: FlagStore, quiet = false): Promise<void> {
  if (!store.ws) return;
  if (!store.ws.config.codegen.typescript && !store.ws.config.codegen.python) {
    if (quiet) return;
    const pick = await vscode.window.showInformationMessage(
      'No output file for flag types. Run project setup to add one, or set codegen.typescript (or codegen.python) in .flagsmith-devkit.json.',
      "Run setup",
      "Open config",
    );
    if (pick === "Run setup") await vscode.commands.executeCommand("flagsmithDevkit.setupProject");
    if (pick === "Open config") await vscode.window.showTextDocument(vscode.Uri.file(`${store.ws.root}/.flagsmith-devkit.json`));
    return;
  }
  const summary = runCodegen(store.ws, store.snapshot!, store.refs);
  const written = summary.results.filter((r) => r.status === "written").map((r) => r.file);
  const message = `Flagsmith types: ${written.length ? `updated ${written.join(", ")}` : "already up to date"}`;
  if (!quiet) void vscode.window.showInformationMessage(message);
  else if (written.length) void vscode.window.setStatusBarMessage(`$(check) ${message}`, 4000);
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
    reg("toggleFlag", async (target?: Target, envName?: string) => {
      if (typeof target === "object") envName ??= target.env;
      const key = keyOf(target) ?? (await pickFlag(store, "Flag to toggle"));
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

    reg("findUsages", async (target?: Target) => {
      const key = keyOf(target) ?? (await pickFlag(store, "Find usages of flag"));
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
    reg("setLocalOverride", async (target?: Target, value?: string) => {
      if (!store.ws) return;
      const key = keyOf(target) ?? (await pickFlag(store, "Flag to override locally"));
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

    // Create-experiment flow: name → flags → owner → collision check (offer a layer) → write, sync, regenerate.
    reg("createExperiment", async (preselect?: string) => {
      if (!store.ws || !store.snapshot) return;
      const existing = store.ws.experiments.experiments.map((e) => e.name);
      const name = await vscode.window.showInputBox({
        title: "New experiment (1/4): name",
        prompt: "Experiment name",
        placeHolder: "my_experiment",
        validateInput: (v) =>
          !/^[A-Za-z0-9_-]+$/.test(v) ? "Letters, digits, _ and - only" : existing.includes(v) ? "An experiment with this name already exists" : null,
      });
      if (!name) return;

      const NEW = "$(add) New flag…";
      const picks = await vscode.window.showQuickPick(
        [
          { label: NEW, description: "create one or more new flags (off)", key: "" },
          ...store.keys().map((k) => ({
            label: k,
            key: k,
            description: `${store.flag(k)?.states[store.env]?.enabled ? "on" : "off"} in ${store.env}`,
            picked: k === preselect,
          })),
        ],
        { title: "New experiment (2/4): flags", canPickMany: true, placeHolder: "Flags this experiment bundles" },
      );
      if (!picks) return;
      const flags = picks.filter((p) => p.key).map((p) => p.key);
      if (picks.some((p) => p.label === NEW)) {
        const extra = await vscode.window.showInputBox({ title: "New flag keys", prompt: "Comma-separated, e.g. my_flag, my_other_flag" });
        if (extra === undefined) return;
        flags.push(...extra.split(",").map((s) => s.trim()).filter(Boolean));
      }
      if (!flags.length) return void vscode.window.showWarningMessage("An experiment needs at least one flag.");

      const owner = await vscode.window.showInputBox({ title: "New experiment (3/4): owner", prompt: "Owner (optional)", placeHolder: "@alice" });
      if (owner === undefined) return;
      const status = await vscode.window.showQuickPick(["running", "draft"], { title: "New experiment (4/4): status" });
      if (!status) return;

      const def: NewExperiment = { name, flags, owner: owner || undefined, status: status as "running" | "draft" };
      const collisions = (await previewNewExperiment(store.ws, store.refs, def)).filter((c) => !c.layer);
      if (collisions.length) {
        const others = collisions.map((c) => (c.a === name ? c.b : c.a));
        const where = [...new Set(collisions.flatMap((c) => [...c.components.map((n) => `<${n}>`), ...c.routes, ...c.files]))].join(", ");
        const choice = await vscode.window.showWarningMessage(
          `"${name}" overlaps ${others.join(", ")} on ${where}. Users could get both experiments at once.`,
          { modal: true },
          "Put in a layer…",
          "Create anyway",
        );
        if (!choice) return;
        if (choice === "Put in a layer…") {
          const suggested = store.ws.experiments.experiments.find((e) => others.includes(e.name))?.layer ?? others[0]!.split("_")[0];
          const layer = await vscode.window.showInputBox({
            prompt: `Layer shared with ${others.join(", ")} (add them to it too in flags.experiments.yaml)`,
            value: suggested,
            validateInput: (v) => (/^[A-Za-z0-9_-]+$/.test(v) ? null : "Letters, digits, _ and - only"),
          });
          if (!layer) return;
          def.layer = layer;
        }
      }

      const file = addExperiment(store.ws.root, def);
      await store.reload(); // re-reads flags.experiments.yaml
      const ws = store.ws!;
      const actions = await syncExperiments(store.api, ws.config.projectId, ws.experiments);
      await store.refresh();
      if (ws.config.codegen.typescript || ws.config.codegen.python) runCodegen(ws, store.snapshot!, store.refs);
      const created = actions.filter((a) => a.kind === "create-flag").map((a) => a.flag);
      const open = await vscode.window.showInformationMessage(
        `Experiment "${name}" created${created.length ? `; new flags (off): ${created.join(", ")}` : ""}.`,
        "Open flags.experiments.yaml",
        "Generate tests",
      );
      if (open === "Open flags.experiments.yaml") await vscode.window.showTextDocument(vscode.Uri.file(file));
      if (open === "Generate tests") await vscode.commands.executeCommand("flagsmithDevkit.generateTests", undefined, name);
    }),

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

    reg("openInDashboard", async (target?: Target) => {
      if (!store.ws) return;
      const key = keyOf(target);
      const flag = key ? store.flag(key) : undefined;
      await vscode.env.openExternal(vscode.Uri.parse(dashboardFlagUrl(store.ws, store.environment()?.apiKey, flag?.id)));
    }),
  );
}
