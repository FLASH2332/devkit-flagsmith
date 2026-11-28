import * as vscode from "vscode";
import { registerAgent } from "./agent/index.js";
import { registerCommands } from "./commands/index.js";
import { registerCodeActions } from "./providers/code-actions.js";
import { registerCodeLens } from "./providers/codelens.js";
import { registerCompletion } from "./providers/completion.js";
import { registerDiagnostics } from "./providers/diagnostics.js";
import { registerHover } from "./providers/hover.js";
import { FlagStore } from "./state.js";
import { FlagsTree } from "./ui/flags-tree.js";
import { registerStatusBar } from "./ui/status-bar.js";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const store = new FlagStore(context);

  context.subscriptions.push(
    store,
    registerCommands(store),
    registerDiagnostics(store),
    registerHover(store),
    registerCodeLens(store),
    registerCodeActions(store),
    registerCompletion(store),
    registerStatusBar(store),
    vscode.window.registerTreeDataProvider("flagsmithDevkit.flags", new FlagsTree(store)),
  );

  // Flag Agent UI (MCP server, pending changes, feature requests) must never break activation.
  try {
    context.subscriptions.push(registerAgent(context, store));
  } catch (err) {
    console.error("Flagsmith DevKit: agent UI failed to start", err);
  }

  // Reload when DevKit config or local overrides change on disk.
  const configWatcher = vscode.workspace.createFileSystemWatcher("**/{.flagsmith-devkit.json,flags.deps.yaml,flags.experiments.yaml,.env}");
  const localWatcher = vscode.workspace.createFileSystemWatcher("**/.flagsmith-local.json");
  const reload = () => void store.reload();
  const reloadLocal = () => store.reloadLocal();
  context.subscriptions.push(
    configWatcher,
    localWatcher,
    configWatcher.onDidChange(reload),
    configWatcher.onDidCreate(reload),
    localWatcher.onDidChange(reloadLocal),
    localWatcher.onDidCreate(reloadLocal),
    localWatcher.onDidDelete(reloadLocal),
    // Keep the workspace-wide reference index current as files are saved.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (store.owns(doc)) void store.refresh({ quiet: true });
    }),
  );

  await vscode.commands.executeCommand("setContext", "flagsmithDevkit.active", await store.init());
}

export function deactivate(): void {}
