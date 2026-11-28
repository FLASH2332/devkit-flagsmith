import * as vscode from "vscode";
import { listPlans, type Plan } from "@flagsmith-devkit/core";
import { ago, type FlagStore } from "../state.js";

const RECENT_DECIDED = 10;

const ICON: Record<Plan["status"], vscode.ThemeIcon> = {
  pending: new vscode.ThemeIcon("git-pull-request-draft", new vscode.ThemeColor("charts.yellow")),
  approved: new vscode.ThemeIcon("sync~spin", new vscode.ThemeColor("charts.blue")),
  applied: new vscode.ThemeIcon("pass-filled", new vscode.ThemeColor("testing.iconPassed")),
  rejected: new vscode.ThemeIcon("circle-slash", new vscode.ThemeColor("disabledForeground")),
  failed: new vscode.ThemeIcon("error", new vscode.ThemeColor("errorForeground")),
};

/** Explorer view "Pending changes": agent plans waiting for approval, then the recently decided ones. */
export class PlansTree implements vscode.TreeDataProvider<Plan> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: FlagStore) {}

  refresh(): void {
    this.changed.fire();
  }

  plans(): { pending: Plan[]; decided: Plan[] } {
    const all = this.store.ws ? listPlans(this.store.ws) : [];
    const pending = all.filter((p) => p.status === "pending" || p.status === "approved");
    return { pending, decided: all.filter((p) => !pending.includes(p)).slice(0, RECENT_DECIDED) };
  }

  getChildren(node?: Plan): Plan[] {
    if (node) return [];
    const { pending, decided } = this.plans();
    return [...pending, ...decided];
  }

  getTreeItem(plan: Plan): vscode.TreeItem {
    const item = new vscode.TreeItem(plan.title, vscode.TreeItemCollapsibleState.None);
    item.id = plan.id;
    item.iconPath = ICON[plan.status] ?? ICON.failed;
    item.description = plan.status === "pending" ? ago(plan.createdAt) : `${plan.status} · ${ago(plan.decidedAt ?? plan.createdAt)}`;
    // Plain text: title, reason and preview are written by the agent.
    item.tooltip = `${plan.title} (${plan.status})\n\n${plan.reason}\n\n${plan.preview}`;
    item.contextValue = `plan.${plan.status}`;
    item.command = { command: "flagsmithDevkit.reviewPlan", title: "Review change", arguments: [plan.id] };
    return item;
  }
}
