import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import { addGitignoreEntries } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";
import {
  isFlagsmithCloud,
  MCP_SERVER_NAME,
  MCP_TARGETS,
  mergeMcpConfig,
  mergeOfficialMcpConfig,
  officialStartCommand,
  type McpConfigTarget,
} from "./mcp-config.js";

const ASKED_KEY = "flagsmithDevkit.mcpOffered";

/** Copy the bundled server to the extension's storage, a path that survives extension updates. */
function stableServerPath(context: vscode.ExtensionContext): string {
  const bundled = context.asAbsolutePath("dist/mcp.js");
  try {
    mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
    const copy = join(context.globalStorageUri.fsPath, "mcp.js");
    copyFileSync(bundled, copy);
    return copy;
  } catch {
    return bundled;
  }
}

const OFFICIAL_WARNING = "Flagsmith's server changes flags directly, without DevKit's approval step.";

/** What the agent still needs before Flagsmith's own server answers. */
async function officialNextStep(apiUrl: string): Promise<void> {
  if (isFlagsmithCloud(apiUrl)) {
    void vscode.window.showInformationMessage("Flagsmith's server added. Sign in from your agent (Claude Code: /mcp).");
    return;
  }
  const pick = await vscode.window.showInformationMessage(
    "Flagsmith's server added. For self-hosted Flagsmith, start its container and set FLAGSMITH_ADMIN_KEY where the agent runs.",
    "Copy start command",
  );
  if (pick) await vscode.env.clipboard.writeText(officialStartCommand(apiUrl));
}

const agentFolder = (root: string) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root))?.uri.fsPath ?? root;

/**
 * VS Code's agent gets the server automatically. For Claude Code and Cursor, ask once per
 * workspace before writing .mcp.json. The copied server is refreshed on every activation.
 */
export async function offerMcpConfig(context: vscode.ExtensionContext, store: FlagStore): Promise<void> {
  if (!store.ws) return;
  const serverPath = stableServerPath(context);
  const dir = agentFolder(store.ws.root);
  const file = join(dir, MCP_TARGETS.claude.file);
  const current = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (current?.includes(MCP_SERVER_NAME) || context.workspaceState.get(ASKED_KEY)) return;
  await context.workspaceState.update(ASKED_KEY, true);
  const pick = await vscode.window.showInformationMessage(
    `Add MCP servers to .mcp.json for Claude Code and Cursor? (VS Code's agent already has DevKit's.) ${OFFICIAL_WARNING}`,
    "Add DevKit",
    "Add DevKit + Flagsmith's",
    "No",
  );
  if (!pick || pick === "No") return;
  const official = pick !== "Add DevKit";
  addGitignoreEntries(dir, [MCP_TARGETS.claude.file]);
  let text = mergeMcpConfig(current, "claude", serverPath, store.ws.root);
  if (official) text = mergeOfficialMcpConfig(text, "claude", store.ws.apiUrl);
  writeFileSync(file, text);
  void vscode.window.showInformationMessage("Added to .mcp.json (gitignored: it holds a path on this machine). Restart the agent to pick it up.");
  if (official) await officialNextStep(store.ws.apiUrl);
}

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
  const dir = agentFolder(root);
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
  const also = await vscode.window.showQuickPick(["DevKit only", "DevKit and Flagsmith's official server"], {
    placeHolder: OFFICIAL_WARNING,
  });
  if (!also) return;
  const official = also !== "DevKit only";
  const serverPath = stableServerPath(context);
  const written: string[] = [];
  for (const { target } of picks) {
    const file = join(dir, MCP_TARGETS[target].file);
    let text: string;
    try {
      text = mergeMcpConfig(existsSync(file) ? readFileSync(file, "utf8") : undefined, target, serverPath, root);
    } catch (err) {
      throw new Error(`${MCP_TARGETS[target].file}: ${(err as Error).message}; fix or remove it and try again.`);
    }
    if (official) text = mergeOfficialMcpConfig(text, target, store.ws.apiUrl);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    written.push(MCP_TARGETS[target].file);
  }
  const open = await vscode.window.showInformationMessage(
    `Flagsmith DevKit MCP server added to ${written.join(" and ")}. Restart the agent to pick it up. It needs node on PATH.`,
    "Open",
  );
  if (open) await vscode.window.showTextDocument(vscode.Uri.file(join(dir, written[0]!)));
  if (official) await officialNextStep(store.ws.apiUrl);
}
