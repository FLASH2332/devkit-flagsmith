import * as vscode from "vscode";
import { registerAgent } from "./agent/index.js";
import { offerMcpConfig } from "./agent/mcp.js";
import { registerCommands } from "./commands/index.js";
import { registerProjectCommands } from "./commands/project.js";
import { registerTerminalCommands } from "./commands/terminal.js";
import { registerCodeActions } from "./providers/code-actions.js";
import { registerCodeLens } from "./providers/codelens.js";
import { registerCompletion } from "./providers/completion.js";
import { registerDiagnostics } from "./providers/diagnostics.js";
import { registerHover } from "./providers/hover.js";
import { FlagStore } from "./state.js";
import { ActionsTree } from "./ui/actions-tree.js";
import { registerReports } from "./ui/reports.js";
import { FlagsTree } from "./ui/flags-tree.js";
import { registerStatusBar } from "./ui/status-bar.js";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const store = new FlagStore(context);

  context.subscriptions.push(
    store,
    registerCommands(store),
    registerProjectCommands(store),
    registerTerminalCommands(context, store),
    vscode.window.registerTreeDataProvider("flagsmithDevkit.actions", new ActionsTree(store)),
    registerDiagnostics(store),
    registerHover(store),
    registerCodeLens(store),
    registerCodeActions(store),
    registerCompletion(store),
    registerStatusBar(store),
    flagsView(store),
    registerReports(store),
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
  const activate = async (ready: Promise<boolean>) => {
    const active = await ready;
    await vscode.commands.executeCommand("setContext", "flagsmithDevkit.active", active);
    if (active) void offerMcpConfig(context, store).catch((err) => console.error("Flagsmith DevKit: MCP offer failed", err));
  };
  const reload = () => void activate(store.reload());
  const reloadLocal = () => store.reloadLocal();
  context.subscriptions.push(
    configWatcher,
    localWatcher,
    configWatcher.onDidChange(reload),
    configWatcher.onDidCreate(reload),
    configWatcher.onDidDelete(reload),
    localWatcher.onDidChange(reloadLocal),
    localWatcher.onDidCreate(reloadLocal),
    localWatcher.onDidDelete(reloadLocal),
    // Keep the workspace-wide reference index current as files are saved.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (store.owns(doc)) void store.refresh({ quiet: true });
    }),
  );

  await activate(store.init());
}

/** The flags view, with the selected environment in its header. */
function flagsView(store: FlagStore): vscode.Disposable {
  const view = vscode.window.createTreeView("flagsmithDevkit.flags", { treeDataProvider: new FlagsTree(store) });
  const update = () => (view.description = store.ws ? store.env : undefined);
  update();
  return vscode.Disposable.from(view, store.onDidChange(update));
}

export function deactivate(): void {}
