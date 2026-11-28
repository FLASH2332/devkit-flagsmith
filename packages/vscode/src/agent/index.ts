import { basename } from "node:path";
import * as vscode from "vscode";
import { getPlan, planFingerprint, type Plan } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";
import { FeatureRequests } from "./feature-requests.js";
import { registerMcpProvider, writeMcpConfig } from "./mcp.js";
import { PlanReview } from "./plan-webview.js";
import { PlansTree } from "./plans-tree.js";

/**
 * Flag Agent UI: MCP server registration, the Pending changes view with Approve / Reject,
 * new-plan notifications and GitHub feature request notifications. Never throws into activation.
 */
export function registerAgent(context: vscode.ExtensionContext, store: FlagStore): vscode.Disposable {
  const output = vscode.window.createOutputChannel("Flagsmith DevKit Agent");
  const log = (msg: string) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);
  const disposables: vscode.Disposable[] = [];
  const guard = (what: string, fn: () => vscode.Disposable | void) => {
    try {
      const d = fn();
      if (d) disposables.push(d);
    } catch (err) {
      log(`${what} failed: ${(err as Error).message}`);
    }
  };

  const review = new PlanReview(store, log);
  const tree = new PlansTree(store);
  const features = new FeatureRequests(context, store, log);
  // Registered at once so the poller's timer is disposed even if a later step throws.
  context.subscriptions.push(output, review, features);

  guard("MCP server registration", () => registerMcpProvider(context, store, log));

  guard("Pending changes view", () => {
    const view = vscode.window.createTreeView("flagsmithDevkit.plans", { treeDataProvider: tree });
    const update = () => {
      tree.refresh();
      let n = 0;
      try {
        n = tree.plans().pending.length;
      } catch (err) {
        log(`Reading plans failed: ${(err as Error).message}`);
      }
      view.badge = n ? { value: n, tooltip: `${n} change${n === 1 ? "" : "s"} waiting for approval` } : undefined;
      view.description = n ? `${n} pending` : undefined;
    };
    update();
    return vscode.Disposable.from(view, store.onDidChange(update), review.onDidChangePlans(update));
  });

  guard("Plan watcher", () => {
    const notified = new Set<string>();
    const watcher = vscode.workspace.createFileSystemWatcher("**/.flagsmith-devkit/plans/*.json");
    const onCreate = (uri: vscode.Uri) => {
      review.changed();
      const id = basename(uri.fsPath, ".json");
      if (!store.ws || notified.has(id)) return;
      let plan: Plan | undefined;
      try {
        plan = getPlan(store.ws, id);
      } catch (err) {
        return log(`Reading plan ${id} failed: ${(err as Error).message}`);
      }
      if (plan?.status !== "pending") return;
      notified.add(id);
      log(`Agent proposed ${id}: ${plan.title}`);
      const seen = planFingerprint(plan);
      void vscode.window.showInformationMessage(`Agent proposed: ${plan.title}`, "Review", "Approve", "Reject").then((pick) => {
        if (pick === "Review") return vscode.commands.executeCommand("flagsmithDevkit.reviewPlan", id);
        if (pick === "Approve") return vscode.commands.executeCommand("flagsmithDevkit.approvePlan", id, seen);
        if (pick === "Reject") return vscode.commands.executeCommand("flagsmithDevkit.rejectPlan", id);
      });
    };
    return vscode.Disposable.from(
      watcher,
      watcher.onDidCreate(onCreate),
      watcher.onDidChange(() => review.changed()),
      watcher.onDidDelete(() => review.changed()),
    );
  });

  // ---- commands --------------------------------------------------------------
  const reg = (id: string, fn: (...args: any[]) => unknown) =>
    vscode.commands.registerCommand(`flagsmithDevkit.${id}`, async (...args: any[]) => {
      try {
        return await fn(...args);
      } catch (err) {
        log(`${id}: ${(err as Error).message}`);
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
      }
    });

  /** Plan id from a command argument (id string or tree item), else ask. */
  const planId = async (arg: unknown, placeHolder: string): Promise<{ id: string; seen?: string } | undefined> => {
    if (typeof arg === "string") return { id: arg };
    // A tree item is the plan as it was listed.
    if (arg && typeof arg === "object" && "id" in arg && typeof arg.id === "string") {
      return { id: arg.id, seen: "actions" in arg ? planFingerprint(arg as Plan) : undefined };
    }
    const { pending } = tree.plans();
    if (!pending.length) {
      void vscode.window.showInformationMessage("No changes are waiting for approval.");
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      pending.map((p) => ({ label: p.title, description: p.source, detail: p.reason, id: p.id, seen: planFingerprint(p) })),
      { placeHolder },
    );
    return picked && { id: picked.id, seen: picked.seen };
  };

  disposables.push(
    reg("reviewPlan", async (arg?: unknown) => {
      const picked = await planId(arg, "Change to review");
      if (picked) review.open(picked.id);
    }),
    reg("approvePlan", async (arg?: unknown, seen?: unknown) => {
      const picked = await planId(arg, "Change to approve and apply");
      if (picked) await review.approve(picked.id, typeof seen === "string" ? seen : picked.seen);
    }),
    reg("rejectPlan", async (arg?: unknown) => {
      const picked = await planId(arg, "Change to reject");
      if (picked) review.reject(picked.id);
    }),
    reg("refreshPlans", () => review.changed()),
    reg("writeMcpConfig", () => writeMcpConfig(context, store)),
    reg("checkFeatureRequests", () => features.check(true)),
  );

  return vscode.Disposable.from(...disposables);
}
