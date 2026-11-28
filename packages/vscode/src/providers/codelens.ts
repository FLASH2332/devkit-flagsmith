import * as vscode from "vscode";
import { rolloutSuffix } from "@flagsmith-devkit/core";
import { ago, daysUntil, type FlagStore } from "../state.js";

/** Feature 9: a line above each flag check with its rollout state in every environment. */
export function registerCodeLens(store: FlagStore): vscode.Disposable {
  const changed = new vscode.EventEmitter<void>();
  const provider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: changed.event,
    provideCodeLenses(doc) {
      if (!store.snapshot || !vscode.workspace.getConfiguration("flagsmithDevkit").get("codeLens", true)) return [];
      const lenses: vscode.CodeLens[] = [];
      const seen = new Set<string>();
      for (const ref of store.docRefs(doc)) {
        const id = `${ref.line}:${ref.key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const range = new vscode.Range(ref.line - 1, 0, ref.line - 1, 0);
        const flag = store.flag(ref.key);
        if (!flag) {
          lenses.push(
            new vscode.CodeLens(range, {
              title: `$(error) ${ref.key}: not in Flagsmith, click to create`,
              command: "flagsmithDevkit.createFlag",
              arguments: [ref.key],
            }),
          );
          continue;
        }
        const envs = store.envNames
          .map((env) => {
            const s = flag.states[env];
            const mark = !s ? "–" : s.enabled ? "✓" : "✗";
            return `${env === store.env ? `[${env}]` : env} ${mark}${s ? rolloutSuffix(s).replace(" · ", " ") : ""}`;
          })
          .join("  ");
        const updated = Object.values(flag.states)
          .map((s) => s.updatedAt)
          .filter((d): d is string => !!d)
          .sort()
          .at(-1);
        const current = flag.states[store.env];
        const rollout = current?.rolloutPercent;
        const meta = store.meta.get(flag.name);
        const expiry = meta?.expires ? (daysUntil(meta.expires) < 0 ? `  · $(warning) expired ${meta.expires}` : `  · expires ${meta.expires}`) : "";
        const who = meta?.owners.length
          ? ` · owner ${meta.owners.join(", ")}`
          : flag.lastChange?.by
          ? ` by ${flag.lastChange.by}`
          : flag.owners.length
            ? ` · owner ${flag.owners[0]}`
            : "";
        lenses.push(
          new vscode.CodeLens(range, {
            title: `$(flag) ${flag.name}  ${envs}  · rollout ${rollout === null || rollout === undefined ? "targeted" : `${rollout}%`} in ${store.env}  · changed ${ago(flag.lastChange?.at ?? updated)}${flag.lastChange?.by && meta?.owners.length ? ` by ${flag.lastChange.by}` : ""}${who}${expiry}`,
            tooltip: `Click to turn ${current?.enabled ? "off" : "on"} in ${store.env}`,
            command: "flagsmithDevkit.toggleFlag",
            arguments: [flag.name, store.env],
          }),
        );
        if (store.local[flag.name] !== undefined) {
          lenses.push(
            new vscode.CodeLens(range, {
              title: `$(beaker) local: ${JSON.stringify(store.local[flag.name])}`,
              command: "flagsmithDevkit.manageLocalOverrides",
            }),
          );
        }
      }
      return lenses;
    },
  };
  return vscode.Disposable.from(
    changed,
    vscode.languages.registerCodeLensProvider({ scheme: "file" }, provider),
    store.onDidChange(() => changed.fire()),
  );
}
