import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import { addGitignoreEntries, findUp, listPlans } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";

const TERMINAL = "Flagsmith DevKit";
const SAFE = /^[A-Za-z0-9_.-]+$/;

function terminal(cwd: string): vscode.Terminal {
  const open = vscode.window.terminals.find((t) => t.name === TERMINAL && !t.exitStatus);
  return open ?? vscode.window.createTerminal({ name: TERMINAL, cwd });
}

async function projectFolder(store: FlagStore): Promise<string | undefined> {
  if (store.ws) return store.ws.root;
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length <= 1) return folders[0]?.uri.fsPath;
  return (await vscode.window.showWorkspaceFolderPick({ placeHolder: "Which folder should DevKit use?" }))?.uri.fsPath;
}

/**
 * Commands that run the bundled CLI (dist/cli.js) in a terminal, so every CLI feature is in the
 * command palette and prompts such as `plan approve` get a real terminal. Needs `node` on PATH.
 */
export function registerTerminalCommands(context: vscode.ExtensionContext, store: FlagStore): vscode.Disposable {
  const run = async (args: string) => {
    const root = await projectFolder(store);
    if (!root) throw new Error("Open a folder first.");
    const t = terminal(root);
    t.show();
    t.sendText(`node "${context.asAbsolutePath("dist/cli.js")}" -C "${root}" ${args}`);
  };

  const reg = (id: string, fn: () => unknown) =>
    vscode.commands.registerCommand(`flagsmithDevkit.${id}`, async () => {
      try {
        await fn();
      } catch (err) {
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
      }
    });

  const simple: Record<string, string> = {
    setupProject: "init",
    check: "-r check",
    health: "-r health",
    stale: "-r stale",
    diffEnvironments: "-r diff",
    collisions: "collisions",
    reviewChanges: "review",
    listExperiments: "experiments",
    syncExperiments: "experiments sync",
    suggest: "suggest",
    listPlans: "plan list",
    setupWorkflow: "workflow",
  };

  return vscode.Disposable.from(
    ...Object.entries(simple).map(([id, args]) => reg(id, () => run(args))),

    reg("watch", async () => {
      const rules = store.ws?.config.watch.rules ?? [];
      if (!rules.length) return vscode.window.showInformationMessage("Add a watch.rules entry to .flagsmith-devkit.json first.");
      const picked = await vscode.window.showQuickPick(
        rules.filter((r) => SAFE.test(r.flag)).map((r) => ({ label: r.flag, description: `${r.env} · ${r.url}` })),
        { placeHolder: "Metric rule to watch (suggest only, changes nothing)" },
      );
      if (picked) await run(`watch --rule ${picked.label} --mode suggest`);
    }),

    reg("deleteFlag", async () => {
      const key = await vscode.window.showQuickPick(store.keys().filter((k) => SAFE.test(k)), { placeHolder: "Flag to delete" });
      if (!key) return;
      const ok = await vscode.window.showWarningMessage(`Delete ${key} from Flagsmith in every environment?`, { modal: true }, "Delete");
      if (ok === "Delete") await run(`delete ${key}`);
    }),

    reg("approvePlanInTerminal", async () => {
      if (!store.ws) return;
      const pending = listPlans(store.ws).filter((p) => p.status === "pending" && SAFE.test(p.id));
      if (!pending.length) return vscode.window.showInformationMessage("No changes are waiting for approval.");
      const picked = await vscode.window.showQuickPick(
        pending.map((p) => ({ label: p.title, detail: p.reason, id: p.id })),
        { placeHolder: "Change to approve in the terminal" },
      );
      if (picked) await run(`plan approve ${picked.id}`);
    }),

    reg("proposeFeature", async () => {
      const issue = await vscode.window.showInputBox({
        prompt: "GitHub issue number (leave empty to pick a markdown file)",
        validateInput: (v) => (/^\d*$/.test(v) ? null : "Digits only"),
      });
      if (issue === undefined) return;
      if (issue) return run(`propose-feature ${issue}`);
      const file = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Markdown: ["md"] } }))?.[0];
      if (file) await run(`propose-feature --file "${file.fsPath}"`);
    }),

    reg("configureModel", async () => {
      const root = await projectFolder(store);
      if (!root) return;
      const found = findUp(".env", root);
      const file = found ?? join(root, ".env");
      const uri = vscode.Uri.file(file);
      if (!found) addGitignoreEntries(root, [".env"]);
      if (!existsSync(file) || !readFileSync(file, "utf8").includes("DEVKIT_LLM_")) {
        const current = existsSync(file) ? readFileSync(file, "utf8") : "";
        const block = [
          "# Optional model (any OpenAI-compatible API). Remove the # and fill in:",
          "# DEVKIT_LLM_API_KEY=",
          "# DEVKIT_LLM_BASE_URL=http://localhost:11434/v1",
          "# DEVKIT_LLM_MODEL=",
          "",
        ].join("\n");
        await vscode.workspace.fs.writeFile(uri, Buffer.from(`${current}${current && !current.endsWith("\n") ? "\n" : ""}${block}`));
      }
      await vscode.window.showTextDocument(uri);
    }),

    reg("demoSetup", async () => {
      const [script] = await vscode.workspace.findFiles("**/scripts/setup.mjs", "**/node_modules/**", 1);
      if (!script) return vscode.window.showInformationMessage("Open the DevKit repository to run the demo setup.");
      const root = dirname(dirname(script.fsPath));
      const t = terminal(root);
      t.show();
      t.sendText(`node "${script.fsPath}"`);
    }),

    reg("openSettings", () => vscode.commands.executeCommand("workbench.action.openSettings", "flagsmithDevkit")),
  );
}
