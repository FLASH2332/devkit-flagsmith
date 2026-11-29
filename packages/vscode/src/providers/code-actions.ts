import * as vscode from "vscode";
import { suggestKeys } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";
import { MISSING_FLAG } from "./diagnostics.js";

/**
 * Feature 5: quick fixes for unknown flag keys: fix the typo or create the flag.
 * Works from the cursor position too, so it doesn't depend on diagnostics being passed in.
 */
export function registerCodeActions(store: FlagStore): vscode.Disposable {
  return vscode.languages.registerCodeActionsProvider(
    { scheme: "file" },
    {
      provideCodeActions(doc, range, context) {
        if (!store.snapshot) return;
        const known = new Set(store.keys());
        const actions: vscode.CodeAction[] = [];
        for (const ref of store.docRefs(doc)) {
          if (known.has(ref.key) || ref.kind !== "call") continue;
          const refRange = store.refRange(ref);
          if (!refRange.intersection(range)) continue;
          const diag = context.diagnostics.filter((d) => d.code === MISSING_FLAG && d.range.intersection(refRange));

          for (const suggestion of suggestKeys(ref.key, known)) {
            const fix = new vscode.CodeAction(`Change to "${suggestion}"`, vscode.CodeActionKind.QuickFix);
            fix.edit = new vscode.WorkspaceEdit();
            fix.edit.replace(doc.uri, refRange, suggestion);
            fix.diagnostics = diag;
            fix.isPreferred = true;
            actions.push(fix);
          }

          if (suggestKeys(ref.key, known).length) {
            const all = new vscode.CodeAction(`Fix every use of "${ref.key}"…`, vscode.CodeActionKind.QuickFix);
            all.command = { command: "flagsmithDevkit.fixTypos", title: "Fix typo everywhere", arguments: [ref.key] };
            all.diagnostics = diag;
            actions.push(all);
          }

          const create = new vscode.CodeAction(`Create "${ref.key}" in Flagsmith (off) and regenerate types`, vscode.CodeActionKind.QuickFix);
          create.command = { command: "flagsmithDevkit.createFlag", title: "Create flag", arguments: [ref.key] };
          create.diagnostics = diag;
          actions.push(create);
        }
        return actions;
      },
    },
    { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
  );
}
