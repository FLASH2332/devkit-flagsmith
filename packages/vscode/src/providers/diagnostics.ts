import * as vscode from "vscode";
import { daysUntil, type FlagStore } from "../state.js";

export const MISSING_FLAG = "missing-flag";

/** Feature 5 (squiggle part), 3, 8 and 11: inline problems on flag references. */
export function registerDiagnostics(store: FlagStore): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection("flagsmith-devkit");

  const update = (doc: vscode.TextDocument) => {
    if (!store.snapshot || !store.owns(doc)) {
      collection.delete(doc.uri);
      return;
    }
    const env = store.env;
    const parentsOff = new Map<string, string[]>();
    for (const rule of store.ws?.deps.rules ?? []) {
      const child = store.flag(rule.child);
      if (!child?.states[env]?.enabled) continue;
      const off = rule.requires.filter((p) => store.flag(p) && !store.flag(p)!.states[env]?.enabled);
      if (off.length) parentsOff.set(rule.child, off);
    }

    const diagnostics: vscode.Diagnostic[] = [];
    for (const ref of store.docRefs(doc)) {
      const range = store.refRange(ref);
      const flag = store.flag(ref.key);
      if (!flag) {
        const d = new vscode.Diagnostic(range, `Flag "${ref.key}" does not exist in Flagsmith.`, vscode.DiagnosticSeverity.Error);
        d.code = MISSING_FLAG;
        d.source = "Flagsmith DevKit";
        diagnostics.push(d);
        continue;
      }
      const health = store.health.get(ref.key);
      if (health && health.verdict !== "active") {
        const d = new vscode.Diagnostic(range, `"${ref.key}" is ${health.ageDays}d old: ${health.reason}.`, vscode.DiagnosticSeverity.Hint);
        d.tags = [vscode.DiagnosticTag.Deprecated];
        d.source = "Flagsmith DevKit";
        diagnostics.push(d);
      }
      const meta = store.meta.get(ref.key);
      if (meta?.expires) {
        const days = daysUntil(meta.expires);
        const warnDays = store.ws?.config.expiry.warnDays ?? 7;
        const owner = meta.owners.length ? ` Owner: ${meta.owners.join(", ")}.` : "";
        if (days < 0 || days <= warnDays) {
          const d = new vscode.Diagnostic(
            range,
            days < 0
              ? `"${ref.key}" expired on ${meta.expires}.${owner} Remove the flag or extend @expires.`
              : `"${ref.key}" expires ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`} (${meta.expires}).${owner}`,
            days < 0 ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
          );
          d.source = "Flagsmith DevKit";
          diagnostics.push(d);
        }
      }
      const off = parentsOff.get(ref.key);
      if (off) {
        const d = new vscode.Diagnostic(
          range,
          `"${ref.key}" is on in ${env} but requires ${off.map((p) => `"${p}"`).join(", ")}, which is off (flags.deps.yaml).`,
          vscode.DiagnosticSeverity.Warning,
        );
        d.source = "Flagsmith DevKit";
        diagnostics.push(d);
      }
    }
    collection.set(doc.uri, diagnostics);
  };

  const updateAll = () => vscode.workspace.textDocuments.forEach(update);
  return vscode.Disposable.from(
    collection,
    vscode.workspace.onDidOpenTextDocument(update),
    vscode.workspace.onDidChangeTextDocument((e) => update(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => collection.delete(doc.uri)),
    store.onDidChange(updateAll),
  );
}
