import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import {
  createLlm,
  detectCollisions,
  diffEnvironments,
  evaluateThreshold,
  findStale,
  gitChangedFiles,
  listPlans,
  readMetric,
  reviewChanges,
  runChecks,
  validateRule,
  type Finding,
  type FlagRef,
} from "@flagsmith-devkit/core";
import type { FlagStore } from "../state.js";

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Report {
  title: string;
  body: string;
}

/** Builds HTML; `link` registers a code location and returns a clickable label for it. */
type Builder = (store: FlagStore, link: (ref: FlagRef) => string) => Report | Promise<Report>;

const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

function findingsTable(findings: Finding[], link: (ref: FlagRef) => string): string {
  if (!findings.length) return `<p class="ok">✔ Nothing to report.</p>`;
  const count = (s: string) => findings.filter((f) => f.severity === s).length;
  const rows = findings.map((f) => [
    `<span class="${f.severity}">${f.severity}</span>`,
    esc(f.check),
    esc(f.message),
    (f.refs ?? []).slice(0, 5).map(link).join("<br>") + ((f.refs?.length ?? 0) > 5 ? `<br>+${f.refs!.length - 5} more` : ""),
  ]);
  return `<p><span class="error">${count("error")} errors</span> · <span class="warning">${count("warning")} warnings</span> · <span class="info">${count("info")} info</span></p>
${table(["Severity", "Check", "Finding", "Code"], rows)}`;
}

/** Branch the risk review compares against, as `devkit review` does by default. */
const REVIEW_BASE = "main";
const METRIC_TIMEOUT_MS = 5000;
const fetchMetric: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(METRIC_TIMEOUT_MS) });

const location = (file: string, line = 1): FlagRef => ({ key: "", file, line, column: 0, endColumn: 0, snippet: "", kind: "call" });

const REPORTS: Record<string, Builder> = {
  reviewChanges: async (s, link) => {
    // Fail loudly: without the branch the review would look clean.
    gitChangedFiles(s.ws!.root, REVIEW_BASE);
    const result = await reviewChanges(s.ws!, s.snapshot!, s.refs, { base: REVIEW_BASE, llm: createLlm() });
    const model = result.usedModel ? "used" : result.modelError ? `failed (${result.modelError})` : "not configured";
    const rows = result.findings
      .filter((f) => !f.dismissed)
      .map((f) => [
        link(location(f.file, f.line)),
        `<span class="${f.score >= 7 ? "error" : f.score >= 4 ? "warning" : "info"}">${esc(f.score)}/10</span>`,
        `${f.summary ? `${esc(f.summary)}<br>` : ""}<span class="sub">${f.reasons.map(esc).join("<br>")}</span>`,
        f.existingFlag ? `use <code>${esc(f.existingFlag)}</code>` : f.suggestedFlag ? `<code>${esc(f.suggestedFlag)}</code>` : "—",
        esc(f.source),
      ]);
    return {
      title: "Risk review",
      body: `<p>Changes compared with <code>${REVIEW_BASE}</code>. Model: ${esc(model)}.</p>
${rows.length ? table(["Code", "Risk", "Why", "Suggested flag", "Found by"], rows) : `<p class="ok">✔ No risky unflagged changes found.</p>`}
${result.hygiene.length ? `<h3>Flag hygiene</h3>${findingsTable(result.hygiene, link)}` : ""}`,
    };
  },

  listExperiments: async (s, link) => {
    const experiments = s.ws!.experiments.experiments;
    const { footprint } = await detectCollisions(s.ws!.root, s.ws!.experiments, s.refs);
    const envs = s.envNames;
    const rows = experiments.map((e) => {
      const flags = e.flags.map((k) => ({ key: k, flag: s.flag(k) }));
      return [
        `<b>${esc(e.name)}</b>`,
        `<span class="${e.status === "running" ? "ok" : ""}">${esc(e.status)}</span>`,
        esc(e.owner ?? "—"),
        flags.map((f) => `<code>${esc(f.key)}</code>${f.flag ? "" : ` <span class="error">(missing)</span>`}`).join("<br>"),
        ...envs.map((env) => flags.map((f) => esc(f.flag?.states[env] ? (f.flag.states[env]!.enabled ? "on" : "off") : "—")).join("<br>")),
        (footprint[e.name] ?? []).map((file) => link(location(file))).join("<br>") || "—",
      ];
    });
    return {
      title: "Experiments",
      body: rows.length ? table(["Experiment", "Status", "Owner", "Flags", ...envs, "Files"], rows) : "<p>No experiments in flags.experiments.yaml.</p>",
    };
  },

  suggest: async (s) => {
    const rows = await Promise.all(
      s.ws!.config.watch.rules.map(async (rule) => {
        const state = s.flag(rule.flag)?.states[rule.env];
        let readings: number[] = [];
        let action = "none";
        let reason: string;
        const invalid = validateRule(rule);
        if (!state) reason = "unknown flag or environment";
        else if (invalid) reason = `invalid rule: ${invalid}`;
        else {
          try {
            for (let i = 0; i < rule.samples; i++) {
              if (i) await new Promise((r) => setTimeout(r, 1000));
              readings.push(await readMetric(rule.url, rule.metric, fetchMetric));
            }
            ({ action, reason } = evaluateThreshold(readings, rule, state.enabled, rule.metric));
          } catch (err) {
            reason = `metric unavailable: ${(err as Error).message}`;
          }
        }
        const label = action === "disable" ? `<span class="error">turn OFF</span>` : action === "enable" ? `<span class="ok">turn ON</span>` : "keep";
        return [`<code>${esc(rule.flag)}</code>`, esc(rule.env), state ? (state.enabled ? "on" : "off") : "—", esc(readings.join(", ") || "—"), label, esc(reason)];
      }),
    );
    return {
      title: "Metric suggestions",
      body: rows.length
        ? `<p>Suggestions only: nothing in Flagsmith changes.</p>${table(["Flag", "Environment", "Now", "Readings", "Suggestion", "Why"], rows)}`
        : "<p>Add a watch.rules entry to .flagsmith-devkit.json first.</p>",
    };
  },

  listPlans: (s) => {
    const rows = listPlans(s.ws!).map((p) => [
      esc(p.title),
      `<span class="${p.status === "applied" ? "ok" : p.status === "failed" ? "error" : p.status === "pending" ? "warning" : ""}">${esc(p.status)}</span>`,
      esc(p.createdAt.slice(0, 16).replace("T", " ")),
      esc(p.source),
      esc(p.reason),
    ]);
    return {
      title: "Agent changes",
      body: rows.length ? table(["Change", "Status", "Proposed", "Source", "Reason"], rows) : "<p>No agent proposals yet.</p>",
    };
  },

  check: async (s, link) => {
    const report = await runChecks(s.ws!, s.snapshot!, s.refs);
    return { title: "All checks", body: findingsTable(report.findings, link) };
  },

  stale: (s, link) => ({
    title: "Stale and missing flags",
    body: findingsTable(findStale(s.snapshot!, s.refs, { maxAgeDays: s.ws!.config.stale.maxAgeDays }), link),
  }),

  health: (s, link) => {
    const today = new Date().toISOString().slice(0, 10);
    const rows = [...s.health.values()].map((h) => {
      const meta = s.meta.get(h.flag);
      const first = s.refs.find((r) => r.key === h.flag);
      const envs = h.envsOn.length === 0 ? "none" : h.envsOn.length === h.envsTotal ? "all" : h.envsOn.join(", ");
      const cls = h.verdict === "active" ? "ok" : h.verdict === "dead" ? "error" : "warning";
      return [
        `<code>${esc(h.flag)}</code>`,
        `${h.ageDays}d`,
        esc(envs),
        first ? `${h.refCount} · ${link(first)}` : "0",
        esc(meta?.owners.join(", ") || "—"),
        meta?.expires ? `<span class="${meta.expires < today ? "error" : ""}">${esc(meta.expires)}</span>` : "—",
        `<span class="${cls}">${esc(h.verdict)}</span><div class="sub">${esc(h.reason)}</div>`,
      ];
    });
    return { title: "Flag health", body: table(["Flag", "Age", "Environments on", "Code refs", "Owner", "Expires", "Status"], rows) };
  },

  diffEnvironments: (s) => {
    const envs = s.envNames;
    const rows = diffEnvironments(s.snapshot!, envs).map((r) => [
      `<code>${esc(r.flag)}</code>`,
      ...envs.map((e) => {
        const v = r.values[e] ?? "—";
        return `<span class="${v.startsWith("on") ? "ok" : v.startsWith("off") ? "error" : ""}">${esc(v)}</span>`;
      }),
    ]);
    return {
      title: "Environment differences",
      body: rows.length
        ? `<p>${rows.length} of ${s.snapshot!.flags.length} flags differ.</p>${table(["Flag", ...envs], rows)}`
        : `<p class="ok">✔ ${esc(envs.join(", "))} are identical.</p>`,
    };
  },
};

function page(report: Report, nonce: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid var(--vscode-panel-border); padding: 6px 10px; text-align: left; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; opacity: .7; }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; white-space: nowrap; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: 0; padding: 4px 12px; cursor: pointer; }
  .sub { opacity: .7; font-size: 11px; }
  .ok { color: var(--vscode-testing-iconPassed); }
  .error { color: var(--vscode-errorForeground); }
  .warning { color: var(--vscode-editorWarning-foreground); }
  .info { color: var(--vscode-charts-blue); }
  code { font-family: var(--vscode-editor-font-family); }
</style></head><body>
<h2>${esc(report.title)}</h2>
<p class="sub">Updated ${esc(new Date().toLocaleTimeString())} <button id="refresh">Refresh</button></p>
${report.body}
<script nonce="${nonce}">
  const api = acquireVsCodeApi();
  document.getElementById("refresh").addEventListener("click", () => api.postMessage({ refresh: true }));
  for (const a of document.querySelectorAll("a[data-ref]")) a.addEventListener("click", () => api.postMessage({ ref: Number(a.dataset.ref) }));
</script></body></html>`;
}

/** Every read-only report, in one reusable panel. */
export function registerReports(store: FlagStore): vscode.Disposable {
  let panel: vscode.WebviewPanel | undefined;
  let current = "check";
  let refs: FlagRef[] = [];

  const render = async (id: string) => {
    if (!store.ws) throw new Error("Set up this project first.");
    await store.refresh();
    if (store.error || !store.snapshot) throw new Error(store.error ?? "No flags loaded yet.");
    const found: FlagRef[] = [];
    const build = async () => REPORTS[id]!(store, (ref) => `<a data-ref="${found.push(ref) - 1}">${esc(ref.file)}:${ref.line}</a>`);
    const report = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Flagsmith: building report" }, build);
    current = id;
    refs = found;
    if (!panel) {
      panel = vscode.window.createWebviewPanel("flagsmithDevkit.report", "Flagsmith report", vscode.ViewColumn.Active, { enableScripts: true });
      panel.onDidDispose(() => (panel = undefined));
      panel.webview.onDidReceiveMessage(async (m: { refresh?: boolean; ref?: number }) => {
        try {
          if (m.refresh) return await render(current);
          const ref = typeof m.ref === "number" ? refs[m.ref] : undefined;
          if (ref) await vscode.window.showTextDocument(store.refUri(ref), { selection: store.refRange(ref), viewColumn: vscode.ViewColumn.Beside });
        } catch (err) {
          void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
        }
      });
    }
    panel.title = report.title;
    panel.webview.html = page(report, randomBytes(16).toString("base64"));
    panel.reveal();
  };

  const reg = (id: string) =>
    vscode.commands.registerCommand(`flagsmithDevkit.${id}`, async () => {
      try {
        await render(id);
      } catch (err) {
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${(err as Error).message}`);
      }
    });

  return vscode.Disposable.from(
    reg("check"),
    reg("health"),
    reg("stale"),
    reg("diffEnvironments"),
    reg("reviewChanges"),
    reg("listExperiments"),
    reg("suggest"),
    reg("listPlans"),
    { dispose: () => panel?.dispose() },
  );
}
