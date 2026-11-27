import * as vscode from "vscode";
import { detectCollisions } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Feature 14: experiment overlap matrix in a webview panel. */
export async function showOverlap(store: FlagStore): Promise<void> {
  if (!store.ws) return;
  const report = await detectCollisions(store.ws.root, store.ws.experiments, store.refs);
  const panel = vscode.window.createWebviewPanel("flagsmithDevkit.overlap", "Experiment overlap", vscode.ViewColumn.Beside, {});
  const names = report.experiments;
  const owners = new Map(store.ws.experiments.experiments.map((e) => [e.name, e]));

  const cell = (a: string, b: string) => {
    if (a === b) return `<td class="self">—</td>`;
    const hit = report.collisions.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
    return hit
      ? `<td class="bad" title="${esc(hit.files.join("\n"))}">✖ ${hit.files.map(esc).join("<br>")}</td>`
      : `<td class="ok">✔</td>`;
  };

  const rows = names
    .map((a) => `<tr><th>${esc(a)}<div class="sub">${esc(owners.get(a)?.flags.join(", ") ?? "")}</div></th>${names.map((b) => cell(a, b)).join("")}</tr>`)
    .join("");

  const footprint = names
    .map((n) => `<li><b>${esc(n)}</b> ${esc(owners.get(n)?.owner ?? "")}: ${(report.footprint[n] ?? []).map((f) => `<code>${esc(f)}</code>`).join(", ") || "<i>no files</i>"}</li>`)
    .join("");

  panel.webview.html = `<!doctype html><html><head><meta charset="utf-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px; }
  table { border-collapse: collapse; margin: 12px 0; }
  th, td { border: 1px solid var(--vscode-panel-border); padding: 8px 12px; text-align: left; vertical-align: top; }
  thead th { font-weight: 600; }
  .sub { font-weight: normal; opacity: .7; font-size: 11px; }
  .ok { color: var(--vscode-testing-iconPassed); }
  .bad { color: var(--vscode-errorForeground); background: color-mix(in srgb, var(--vscode-errorForeground) 10%, transparent); }
  .self { opacity: .4; }
  code { font-family: var(--vscode-editor-font-family); }
</style></head><body>
<h2>Experiment overlap</h2>
<p>${report.collisions.length ? `<b class="bad">${report.collisions.length} collision(s)</b>: running experiments that touch the same files can confound each other's results.` : "No running experiments share files."}</p>
${names.length >= 2 ? `<table><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>` : "<p>Add at least two running experiments to flags.experiments.yaml.</p>"}
<h3>Footprint</h3><ul>${footprint}</ul>
</body></html>`;
}
