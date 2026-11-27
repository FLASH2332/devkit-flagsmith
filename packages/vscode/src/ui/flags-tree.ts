import * as vscode from "vscode";
import type { Flag, FlagRef } from "@flagsmith-devkit/core";
import { ago, type FlagStore } from "../state.js";

type Node =
  | { kind: "flag"; flag: Flag }
  | { kind: "group"; flag: Flag; group: "envs" | "refs" | "deps" }
  | { kind: "env"; flag: Flag; env: string }
  | { kind: "ref"; ref: FlagRef }
  | { kind: "dep"; label: string; ok: boolean };

const VERDICT_ICON: Record<string, vscode.ThemeIcon> = {
  active: new vscode.ThemeIcon("flag", new vscode.ThemeColor("charts.green")),
  "stale-candidate": new vscode.ThemeIcon("flag", new vscode.ThemeColor("charts.yellow")),
  unused: new vscode.ThemeIcon("flag", new vscode.ThemeColor("charts.yellow")),
  dead: new vscode.ThemeIcon("flag", new vscode.ThemeColor("charts.red")),
};

/** Explorer view: every flag → environments, code references and dependencies. */
export class FlagsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: FlagStore) {
    store.onDidChange(() => this.changed.fire());
  }

  private depsOf(flag: Flag): { label: string; ok: boolean }[] {
    const env = this.store.env;
    const out: { label: string; ok: boolean }[] = [];
    for (const r of this.store.ws?.deps.rules ?? []) {
      if (r.child === flag.name) {
        for (const p of r.requires) {
          const ok = !flag.states[env]?.enabled || !!this.store.flag(p)?.states[env]?.enabled;
          out.push({ label: `requires ${p}`, ok });
        }
      }
      if (r.requires.includes(flag.name)) out.push({ label: `required by ${r.child}`, ok: true });
    }
    return out;
  }

  getChildren(node?: Node): Node[] {
    const s = this.store;
    if (!node) return (s.snapshot?.flags ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).map((flag) => ({ kind: "flag", flag }));
    if (node.kind === "flag") {
      const groups: Node[] = [{ kind: "group", flag: node.flag, group: "envs" }, { kind: "group", flag: node.flag, group: "refs" }];
      if (this.depsOf(node.flag).length) groups.push({ kind: "group", flag: node.flag, group: "deps" });
      return groups;
    }
    if (node.kind === "group") {
      if (node.group === "envs") return s.envNames.map((env) => ({ kind: "env", flag: node.flag, env }));
      if (node.group === "refs") return s.refs.filter((r) => r.key === node.flag.name).map((ref) => ({ kind: "ref", ref }));
      return this.depsOf(node.flag).map((d) => ({ kind: "dep", ...d }));
    }
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const s = this.store;
    switch (node.kind) {
      case "flag": {
        const item = new vscode.TreeItem(node.flag.name, vscode.TreeItemCollapsibleState.Collapsed);
        const state = node.flag.states[s.env];
        const local = s.local[node.flag.name];
        item.description = `${state ? (state.enabled ? "on" : "off") : "—"} in ${s.env}${local !== undefined ? ` · local ${JSON.stringify(local)}` : ""}`;
        const health = s.health.get(node.flag.name);
        item.iconPath = VERDICT_ICON[health?.verdict ?? "active"];
        item.tooltip = `${node.flag.description || node.flag.name}\n${health ? `${health.verdict}: ${health.reason}` : ""}`;
        item.contextValue = "flag";
        return item;
      }
      case "group": {
        const labels = { envs: "Environments", refs: "Code references", deps: "Dependencies" };
        const item = new vscode.TreeItem(labels[node.group], vscode.TreeItemCollapsibleState.Collapsed);
        if (node.group === "refs") item.description = String(s.refs.filter((r) => r.key === node.flag.name).length);
        return item;
      }
      case "env": {
        const st = node.flag.states[node.env];
        const item = new vscode.TreeItem(node.env);
        item.description = st ? `${st.enabled ? "on" : "off"}${st.value !== null && st.value !== "" ? ` (${String(st.value)})` : ""} · ${ago(st.updatedAt)}` : "—";
        item.iconPath = new vscode.ThemeIcon(st?.enabled ? "pass-filled" : "circle-slash");
        item.command = { command: "flagsmithDevkit.toggleFlag", title: "Toggle", arguments: [node.flag.name, node.env] };
        item.tooltip = `Click to toggle in ${node.env}`;
        return item;
      }
      case "ref": {
        const item = new vscode.TreeItem(`${node.ref.file}:${node.ref.line}`);
        item.description = node.ref.snippet;
        item.iconPath = new vscode.ThemeIcon(node.ref.kind === "alias" ? "symbol-constant" : "symbol-string");
        item.command = {
          command: "vscode.open",
          title: "Open",
          arguments: [s.refUri(node.ref), { selection: s.refRange(node.ref) }],
        };
        return item;
      }
      case "dep": {
        const item = new vscode.TreeItem(node.label);
        item.iconPath = new vscode.ThemeIcon(node.ok ? "link" : "warning", node.ok ? undefined : new vscode.ThemeColor("charts.red"));
        return item;
      }
    }
  }
}
