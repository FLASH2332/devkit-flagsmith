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

/** Collapsed row holding decided plans, so the view shows what needs attention. */
interface History {
  history: Plan[];
}

/** View "Pending changes": agent plans waiting for approval, with decided ones under History. */
export class PlansTree implements vscode.TreeDataProvider<Plan | History> {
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

  getChildren(node?: Plan | History): (Plan | History)[] {
    if (node) return "history" in node ? node.history : [];
    const { pending, decided } = this.plans();
    return decided.length ? [...pending, { history: decided }] : pending;
  }

  getTreeItem(node: Plan | History): vscode.TreeItem {
    if ("history" in node) {
      const row = new vscode.TreeItem("History", vscode.TreeItemCollapsibleState.Collapsed);
      row.id = "history";
      row.description = String(node.history.length);
      row.iconPath = new vscode.ThemeIcon("history");
      return row;
    }
    const plan = node;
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
