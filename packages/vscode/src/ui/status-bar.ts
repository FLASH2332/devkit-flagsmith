import * as vscode from "vscode";
import type { FlagStore } from "../state.js";

/**
 * Feature 10 (environment switcher) and N2 (local override indicator) — two status bar items.
 */
export function registerStatusBar(store: FlagStore): vscode.Disposable {
  const env = vscode.window.createStatusBarItem("flagsmithDevkit.env", vscode.StatusBarAlignment.Left, 100);
  env.name = "Flagsmith environment";
  env.command = "flagsmithDevkit.switchEnvironment";

  const local = vscode.window.createStatusBarItem("flagsmithDevkit.local", vscode.StatusBarAlignment.Left, 99);
  local.name = "Flagsmith local overrides";
  local.command = "flagsmithDevkit.manageLocalOverrides";

  const render = () => {
    if (store.error) {
      env.text = "$(flag) Flagsmith $(warning)";
      env.tooltip = store.error;
      env.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else {
      env.text = `$(flag) ${store.env}`;
      env.tooltip = `Flagsmith environment for hovers, CodeLens and diagnostics. Click to switch.\n${store.snapshot?.flags.length ?? 0} flags · refreshed ${store.snapshot ? new Date(store.snapshot.fetchedAt).toLocaleTimeString() : "never"}`;
      env.backgroundColor = undefined;
    }
    env.show();

    const count = Object.keys(store.local).length;
    if (count) {
      local.text = `$(beaker) ${count} local override${count === 1 ? "" : "s"}`;
      local.tooltip = Object.entries(store.local)
        .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
        .join("\n");
      local.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      local.show();
    } else {
      local.hide();
    }
  };

  render();
  return vscode.Disposable.from(env, local, store.onDidChange(render));
}
