import * as vscode from "vscode";
import type { FlagStore } from "../state.js";

interface Action {
  label: string;
  command: string;
  icon: string;
}

/** Shown above the groups, so it is always one click away. */
const DASHBOARD: Action = { label: "Open Flagsmith dashboard", command: "openInDashboard", icon: "link-external" };

const GROUPS: { label: string; icon: string; actions: Action[] }[] = [
  {
    label: "Checks",
    icon: "checklist",
    actions: [
      { label: "Run all checks", command: "check", icon: "pass" },
      { label: "Flag health", command: "health", icon: "pulse" },
      { label: "Stale flags", command: "stale", icon: "history" },
      { label: "Compare environments", command: "diffEnvironments", icon: "diff" },
      { label: "Review my changes for risk", command: "reviewChanges", icon: "shield" },
      { label: "Fix flag typos", command: "fixTypos", icon: "wand" },
    ],
  },
  {
    label: "Flags",
    icon: "flag",
    actions: [
      { label: "Search flags", command: "searchFlags", icon: "search" },
      { label: "Create flag", command: "createFlag", icon: "add" },
      { label: "Local overrides", command: "manageLocalOverrides", icon: "beaker" },
      { label: "Regenerate types", command: "regenerateTypes", icon: "symbol-constant" },
    ],
  },
  {
    label: "Experiments and tests",
    icon: "beaker",
    actions: [
      { label: "Create experiment", command: "createExperiment", icon: "rocket" },
      { label: "List experiments", command: "listExperiments", icon: "list-unordered" },
      { label: "Sync experiments", command: "syncExperiments", icon: "cloud-upload" },
      { label: "Experiment overlap and collisions", command: "showOverlap", icon: "table" },
      { label: "Generate flag tests", command: "generateTests", icon: "beaker" },
      { label: "Suggest from metrics", command: "suggest", icon: "lightbulb" },
      { label: "Watch a metric", command: "watch", icon: "eye" },
    ],
  },
  {
    label: "Agent",
    icon: "hubot",
    actions: [
      { label: "Approve in terminal", command: "approvePlanInTerminal", icon: "terminal" },
      { label: "Propose a feature (model)", command: "proposeFeature", icon: "sparkle" },
      { label: "Check GitHub feature requests", command: "checkFeatureRequests", icon: "github" },
    ],
  },
  {
    label: "Setup",
    icon: "gear",
    actions: [
      { label: "Run project setup again", command: "setupProject", icon: "tools" },
      { label: "Configure a model", command: "configureModel", icon: "settings" },
      { label: "Add MCP for other agents", command: "writeMcpConfig", icon: "plug" },
      { label: "Set up GitHub workflow", command: "setupWorkflow", icon: "github-action" },
      { label: "Stop local Flagsmith", command: "stopFlagsmith", icon: "debug-stop" },
      { label: "Reset local Flagsmith data", command: "resetFlagsmith", icon: "database" },
      { label: "Remove DevKit from this project", command: "resetProject", icon: "trash" },
      { label: "Extension settings", command: "openSettings", icon: "settings-gear" },
    ],
  },
];

type Node = (typeof GROUPS)[number] | Action;

/** The DevKit sidebar: every command, grouped. Empty until a project is set up (the welcome view shows). */
export class ActionsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: FlagStore) {
    store.onDidChange(() => this.changed.fire());
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.store.ws || this.store.error ? [DASHBOARD, ...GROUPS] : [];
    return "actions" in node ? node.actions : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const group = "actions" in node;
    const { Expanded, Collapsed, None } = vscode.TreeItemCollapsibleState;
    const item = new vscode.TreeItem(node.label, !group ? None : node.label === "Checks" ? Expanded : Collapsed);
    item.iconPath = new vscode.ThemeIcon(node.icon);
    if (!group) item.command = { command: `flagsmithDevkit.${node.command}`, title: node.label };
    return item;
  }
}
