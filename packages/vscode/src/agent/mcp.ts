import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import type { FlagStore } from "../state.js";
import { MCP_TARGETS, mergeMcpConfig, type McpConfigTarget } from "./mcp-config.js";

/**
 * Registers the bundled MCP server (dist/mcp.js) with VS Code so Copilot agent mode and other
 * in-editor agents see the Flagsmith DevKit tools without any config. Older VS Code: no-op.
 */
export function registerMcpProvider(context: vscode.ExtensionContext, store: FlagStore, log: (msg: string) => void): vscode.Disposable {
  if (!vscode.lm?.registerMcpServerDefinitionProvider) {
    log("MCP: this VS Code has no MCP server API; use 'Flagsmith: Write MCP config for other agents' instead.");
    return new vscode.Disposable(() => undefined);
  }
  const changed = new vscode.EventEmitter<void>();
  let root = store.ws?.root;
  const sub = store.onDidChange(() => {
    if (store.ws?.root === root) return;
    root = store.ws?.root;
    log(`MCP: workspace ${root ?? "(none)"}; refreshing server definition.`);
    changed.fire();
  });
  const provider = vscode.lm.registerMcpServerDefinitionProvider("flagsmithDevkit.mcp", {
    onDidChangeMcpServerDefinitions: changed.event,
    provideMcpServerDefinitions: () => {
      if (!store.ws) return [];
      // The extension host runs on Electron; ELECTRON_RUN_AS_NODE makes it a plain node.
      return [
        new vscode.McpStdioServerDefinition(
          "Flagsmith DevKit",
          process.execPath,
          [context.asAbsolutePath("dist/mcp.js"), "--cwd", store.ws.root],
          { ELECTRON_RUN_AS_NODE: "1" },
        ),
      ];
    },
  });
  return vscode.Disposable.from(provider, sub, changed);
}

/** `Flagsmith: Write MCP config for other agents`: .mcp.json (Claude Code, Cursor) and optionally .vscode/mcp.json. */
export async function writeMcpConfig(context: vscode.ExtensionContext, store: FlagStore): Promise<void> {
  if (!store.ws) throw new Error("No .flagsmith-devkit.json loaded in this workspace.");
  const root = store.ws.root;
  // Agents read config from the folder they are opened in, which can sit above the DevKit config.
  const dir = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root))?.uri.fsPath ?? root;
  const picks = await vscode.window.showQuickPick(
    [
      { label: "Claude Code / Cursor", description: MCP_TARGETS.claude.file, target: "claude" as McpConfigTarget, picked: true },
      {
        label: "VS Code",
        description: `${MCP_TARGETS.vscode.file} (not needed: this extension already registers the server)`,
        target: "vscode" as McpConfigTarget,
      },
    ],
    { canPickMany: true, placeHolder: "Which agents should get the Flagsmith DevKit MCP server?" },
  );
  if (!picks?.length) return;
  const serverPath = context.asAbsolutePath("dist/mcp.js");
  const written: string[] = [];
  for (const { target } of picks) {
    const file = join(dir, MCP_TARGETS[target].file);
    let text: string;
    try {
      text = mergeMcpConfig(existsSync(file) ? readFileSync(file, "utf8") : undefined, target, serverPath, root);
    } catch (err) {
      throw new Error(`${MCP_TARGETS[target].file}: ${(err as Error).message}; fix or remove it and try again.`);
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    written.push(MCP_TARGETS[target].file);
  }
  const open = await vscode.window.showInformationMessage(
    `Flagsmith DevKit MCP server added to ${written.join(" and ")}. Restart the agent to pick it up. It needs node on PATH; run this again after updating the extension.`,
    "Open",
  );
  if (open) await vscode.window.showTextDocument(vscode.Uri.file(join(dir, written[0]!)));
}
