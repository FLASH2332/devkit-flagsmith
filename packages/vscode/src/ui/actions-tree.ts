import * as vscode from "vscode";
import type { FlagStore } from "../state.js";

interface Action {
  label: string;
  command: string;
  icon: string;
}

const GROUPS: { label: string; icon: string; actions: Action[] }[] = [
  {
    label: "Checks",
    icon: "checklist",
    actions: [
      { label: "Run all checks", command: "check", icon: "pass" },
      { label: "Flag health", command: "health", icon: "pulse" },
      { label: "Stale flags", command: "stale", icon: "history" },
      { label: "Compare environments", command: "diffEnvironments", icon: "diff" },
      { label: "Experiment collisions", command: "collisions", icon: "warning" },
      { label: "Review my changes for risk", command: "reviewChanges", icon: "shield" },
    ],
  },
  {
    label: "Flags",
    icon: "flag",
    actions: [
      { label: "Search flags", command: "searchFlags", icon: "search" },
      { label: "Create flag", command: "createFlag", icon: "add" },
      { label: "Toggle flag", command: "toggleFlag", icon: "sync" },
      { label: "Delete flag", command: "deleteFlag", icon: "trash" },
      { label: "Find usages", command: "findUsages", icon: "references" },
      { label: "Local overrides", command: "manageLocalOverrides", icon: "beaker" },
      { label: "Switch environment", command: "switchEnvironment", icon: "server-environment" },
      { label: "Regenerate types", command: "regenerateTypes", icon: "symbol-constant" },
      { label: "Open Flagsmith dashboard", command: "openInDashboard", icon: "link-external" },
    ],
  },
  {
    label: "Experiments and tests",
    icon: "beaker",
    actions: [
      { label: "Create experiment", command: "createExperiment", icon: "rocket" },
      { label: "List experiments", command: "listExperiments", icon: "list-unordered" },
      { label: "Sync experiments", command: "syncExperiments", icon: "cloud-upload" },
      { label: "Show experiment overlap", command: "showOverlap", icon: "table" },
      { label: "Generate flag tests", command: "generateTests", icon: "beaker" },
      { label: "Suggest from metrics", command: "suggest", icon: "lightbulb" },
      { label: "Watch a metric", command: "watch", icon: "eye" },
    ],
  },
  {
    label: "Agent",
    icon: "hubot",
    actions: [
      { label: "Review a proposed change", command: "reviewPlan", icon: "eye" },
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
      { label: "Start the DevKit demo", command: "demoSetup", icon: "play" },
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
    if (!node) return this.store.ws || this.store.error ? GROUPS : [];
    return "actions" in node ? node.actions : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const group = "actions" in node;
    const item = new vscode.TreeItem(node.label, group ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon(node.icon);
    if (!group) item.command = { command: `flagsmithDevkit.${node.command}`, title: node.label };
    return item;
  }
}
