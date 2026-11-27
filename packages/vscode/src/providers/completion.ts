import * as vscode from "vscode";
import { DEFAULT_FUNCTIONS } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";

/** Flag-key autocomplete inside flag calls, e.g. isFeatureEnabled("|"). */
export function registerCompletion(store: FlagStore): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider(
    { scheme: "file" },
    {
      provideCompletionItems(doc, pos) {
        if (!store.snapshot || !store.owns(doc)) return;
        const fns = [...DEFAULT_FUNCTIONS, ...(store.ws?.config.scan.functions ?? [])].join("|");
        const prefix = doc.lineAt(pos.line).text.slice(0, pos.character);
        const m = new RegExp(`\\b(?:${fns})\\s*\\(\\s*['"\`]([A-Za-z0-9_.\\-]*)$`).exec(prefix);
        if (!m) return;
        const typed = m[1]!;
        const range = new vscode.Range(pos.line, pos.character - typed.length, pos.line, pos.character);
        return store.snapshot.flags.map((f) => {
          const item = new vscode.CompletionItem(f.name, vscode.CompletionItemKind.Constant);
          const state = f.states[store.env];
          item.detail = `${store.env}: ${state ? (state.enabled ? "on" : "off") : "—"}`;
          item.documentation = f.description;
          item.range = range;
          const health = store.health.get(f.name);
          if (health && health.verdict !== "active") item.tags = [vscode.CompletionItemTag.Deprecated];
          return item;
        });
      },
    },
    "'",
    '"',
    "`",
  );
}
