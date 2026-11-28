import * as vscode from "vscode";
import { collisionGroups, detectCollisions, previewCombinations, type Collision } from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const where = (c: Collision) =>
  [...c.components.map((x) => `&lt;${esc(x)}&gt;`), ...c.routes.map(esc), ...c.files.map((f) => `<code>${esc(f)}</code>`)].join("<br>");

/** Feature 14: experiment overlap matrix (files, components, routes, layers) and 14c combination preview. */
export async function showOverlap(store: FlagStore): Promise<void> {
  if (!store.ws || !store.snapshot) return;
  const report = await detectCollisions(store.ws.root, store.ws.experiments, store.refs);
  const panel = vscode.window.createWebviewPanel("flagsmithDevkit.overlap", "Experiment overlap", vscode.ViewColumn.Beside, {});
  const names = report.experiments;
  const byName = new Map(store.ws.experiments.experiments.map((e) => [e.name, e]));
  const errors = report.collisions.filter((c) => !c.layer);

  const cell = (a: string, b: string) => {
    if (a === b) return `<td class="self">—</td>`;
    const hit = report.collisions.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
    if (!hit) return `<td class="ok">✔</td>`;
    return hit.layer
      ? `<td class="layer">◐ layer <b>${esc(hit.layer)}</b><div class="sub">${where(hit)}</div></td>`
      : `<td class="bad">✖ ${where(hit)}</td>`;
  };

  const rows = names
    .map((a) => {
      const e = byName.get(a);
      const layer = report.layers[a] ? ` · layer ${esc(report.layers[a]!)}` : "";
      return `<tr><th>${esc(a)}<div class="sub">${esc(e?.flags.join(", ") ?? "")}${layer}</div></th>${names.map((b) => cell(a, b)).join("")}</tr>`;
    })
    .join("");

  const surfaces = names
    .map((n) => {
      const s = report.surfaces[n]!;
      const parts = [
        s.components.length ? `components ${s.components.map((c) => `&lt;${esc(c)}&gt;`).join(", ")}` : "",
        s.routes.length ? `routes ${s.routes.map(esc).join(", ")}` : "",
        s.files.length ? `files ${s.files.map((f) => `<code>${esc(f)}</code>`).join(", ")}` : "",
      ].filter(Boolean);
      return `<li><b>${esc(n)}</b> ${esc(byName.get(n)?.owner ?? "")}: ${parts.join(" · ") || "<i>nothing found</i>"}</li>`;
    })
    .join("");

  const combos = collisionGroups(report.collisions)
    .map((g) => {
      const p = previewCombinations(store.snapshot!, store.ws!.experiments, g, store.envNames);
      const body = p.rows
        .map((r) => {
          const risky = r.on.length > 1;
          const cells = p.environments
            .map((e) => {
              const v = r.percent[e] ?? null;
              const cls = v === null ? "" : risky && v > 0 ? "bad" : v === 0 ? "self" : "";
              return `<td class="num ${cls}">${v === null ? "?" : `${v}%`}</td>`;
            })
            .join("");
          return `<tr><th>${r.on.length ? r.on.map((f) => `<code>${esc(f)}</code>`).join(" + ") : "<i>none</i>"}</th>${cells}</tr>`;
        })
        .join("");
      const notes = p.notes.map((n) => `<p class="sub">${esc(n)}</p>`).join("");
      return `<h3>Flag combinations users see: ${p.experiments.map(esc).join(" × ")}</h3>
<table><thead><tr><th>Flags on</th>${p.environments.map((e) => `<th>${esc(e)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>${notes}`;
    })
    .join("");

  panel.webview.html = `<!doctype html><html><head><meta charset="utf-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px; }
  table { border-collapse: collapse; margin: 12px 0; }
  th, td { border: 1px solid var(--vscode-panel-border); padding: 8px 12px; text-align: left; vertical-align: top; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .sub { font-weight: normal; opacity: .7; font-size: 11px; }
  .ok { color: var(--vscode-testing-iconPassed); }
  .layer { color: var(--vscode-charts-blue); }
  .bad { color: var(--vscode-errorForeground); background: color-mix(in srgb, var(--vscode-errorForeground) 10%, transparent); }
  .self { opacity: .45; }
  code { font-family: var(--vscode-editor-font-family); }
</style></head><body>
<h2>Experiment overlap</h2>
<p>${errors.length ? `<b class="bad">${errors.length} collision(s)</b>: running experiments that share a file, component or route can confound each other. Put them in the same <code>layer</code> to make them mutually exclusive.` : "No unlayered running experiments overlap."}</p>
${names.length >= 2 ? `<table><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>` : "<p>Add at least two running experiments to flags.experiments.yaml.</p>"}
${combos}
<h3>What each experiment touches</h3><ul>${surfaces}</ul>
</body></html>`;
}
