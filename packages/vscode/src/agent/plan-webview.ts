import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { applyPlan, getPlan, planFingerprint, planTouchesProtected, renderPlanPreview, setPlanStatus, type Plan } from "@flagsmith-devkit/core";
import { ago, type FlagStore } from "../state.js";
import { escapeHtml as esc, renderMarkdown } from "./markdown.js";

// Only pending plans can be decided; "approved" means someone (here or the CLI) is applying it right now.
const decidable = (p: Plan) => p.status === "pending";
const FINGERPRINT = /^[0-9a-f]{64}$/;

/**
 * Human side of the agent flow: the "Review change" webview plus the approve / reject actions
 * shared by the webview, the notification and the Pending changes view.
 */
export class PlanReview implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly busy = new Set<string>();
  private readonly emitter = new vscode.EventEmitter<void>();
  /** Plans on disk changed (approve / reject here, or the file watcher). */
  readonly onDidChangePlans = this.emitter.event;

  constructor(
    private readonly store: FlagStore,
    private readonly log: (msg: string) => void,
  ) {}

  /** Call when plan files changed; re-renders the tree and every open panel. */
  changed(): void {
    for (const id of this.panels.keys()) this.render(id);
    this.emitter.fire();
  }

  private plan(id: string): Plan {
    if (!this.store.ws) throw new Error("No .flagsmith-devkit.json loaded in this workspace.");
    const plan = getPlan(this.store.ws, id);
    if (!plan) throw new Error(`No plan ${id}.`);
    return plan;
  }

  open(id: string): void {
    const plan = this.plan(id);
    const existing = this.panels.get(id);
    if (existing) return existing.reveal();
    const panel = vscode.window.createWebviewPanel("flagsmithDevkit.plan", "Flagsmith: Review change", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [],
    });
    panel.iconPath = new vscode.ThemeIcon("git-pull-request");
    this.panels.set(id, panel);
    panel.onDidDispose(() => this.panels.delete(id));
    panel.webview.onDidReceiveMessage((msg: { type?: string; fingerprint?: unknown }) => {
      // The fingerprint names exactly what the page showed; approving anything else is refused.
      const seen = typeof msg.fingerprint === "string" && FINGERPRINT.test(msg.fingerprint) ? msg.fingerprint : undefined;
      const run =
        msg.type === "approve" && seen ? this.approve(id, seen, true) : msg.type === "reject" ? Promise.resolve(this.reject(id)) : undefined;
      run?.catch((err: Error) => {
        this.log(`Plan ${id}: ${err.message}`);
        void vscode.window.showErrorMessage(`Flagsmith DevKit: ${err.message}`);
        this.changed();
      });
    });
    this.render(id, plan);
  }

  /**
   * Approve and apply. `seen` is the fingerprint of the plan as the person saw it (page, notification,
   * list); the apply is refused if the plan file differs from that.
   */
  async approve(id: string, seen?: string, fromPage = false): Promise<void> {
    const ws = this.store.ws;
    const plan = this.plan(id);
    if (!ws || this.busy.has(id)) return;
    if (!decidable(plan)) {
      void vscode.window.showInformationMessage(`"${plan.title}" is already ${plan.status}.`);
      return this.changed();
    }
    const fingerprint = planFingerprint(plan);
    if (seen && seen !== fingerprint) {
      this.log(`Plan ${id} changed since it was shown; not applied.`);
      void vscode.window.showWarningMessage(`"${plan.title}" changed since you saw it. Review it again before approving.`);
      this.open(id);
      return this.changed();
    }
    const client = this.store.api;
    this.busy.add(id);
    try {
      const prot = planTouchesProtected(ws, plan);
      // Outside the review page the person has not seen the changes yet, so always ask.
      if (prot.length || !fromPage) {
        const ok = await vscode.window.showWarningMessage(
          prot.length ? `This changes ${prot.join(", ")} — apply anyway?` : "Apply this change to Flagsmith?",
          { modal: true, detail: `${plan.title}\n\n${this.preview(plan)}` },
          "Apply",
        );
        if (ok !== "Apply") return;
      }
      this.render(id);
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Flagsmith: applying "${plan.title}"…` },
        () => applyPlan(ws, client, id, { confirmProtected: true, fingerprint }),
      );
      const lines = (result.results ?? []).map((r) => `${r.ok ? "✓" : "✗"} ${r.message}`).join("  ·  ");
      this.log(`Plan ${id} ${result.status}: ${lines}${result.error ? ` (${result.error})` : ""}`);
      if (result.status === "applied") void vscode.window.showInformationMessage(`Applied "${plan.title}": ${lines}`);
      else void vscode.window.showErrorMessage(`"${plan.title}" ${result.status}: ${result.error ?? lines}`);
      await this.store.refresh({ quiet: true });
    } finally {
      this.busy.delete(id);
      this.changed(); // also re-enables the buttons after a cancelled confirmation
    }
  }

  /** Rebuilt from the actions that will run: the preview text stored in the plan file is only a copy. */
  private preview(plan: Plan): string {
    const { snapshot, refs } = this.store;
    return plan.status === "pending" && snapshot ? renderPlanPreview(snapshot, refs, plan.actions) : plan.preview;
  }

  reject(id: string): void {
    const ws = this.store.ws;
    const plan = this.plan(id);
    if (!ws || this.busy.has(id)) return;
    if (!decidable(plan)) {
      void vscode.window.showInformationMessage(`"${plan.title}" is already ${plan.status}.`);
      return;
    }
    setPlanStatus(ws, id, "rejected");
    this.log(`Plan ${id} rejected.`);
    void vscode.window.setStatusBarMessage(`$(close) Rejected "${plan.title}"`, 4000);
    this.changed();
  }

  private render(id: string, plan?: Plan): void {
    const panel = this.panels.get(id);
    if (!panel || !this.store.ws) return;
    try {
      plan ??= this.plan(id);
    } catch {
      panel.webview.html = page(panel.webview, "<p>This plan no longer exists.</p>");
      return;
    }
    try {
      const title = String(plan.title);
      panel.title = `Review: ${title.length > 40 ? `${title.slice(0, 39)}…` : title}`;
      panel.webview.html = page(panel.webview, planBody({ ...plan, preview: this.preview(plan) }, planTouchesProtected(this.store.ws, plan), this.busy.has(id), planFingerprint(plan)));
    } catch (err) {
      this.log(`Plan ${id} could not be shown: ${(err as Error).message}`);
      panel.webview.html = page(panel.webview, "<p>This plan file is malformed and cannot be shown or approved.</p>");
    }
  }

  dispose(): void {
    for (const p of this.panels.values()) p.dispose();
    this.emitter.dispose();
  }
}

const STATUS_LABEL: Record<Plan["status"], string> = {
  pending: "Waiting for approval",
  approved: "Applying",
  applied: "Applied",
  rejected: "Rejected",
  failed: "Failed",
};

function planBody(plan: Plan, prot: string[], busy: boolean, fingerprint: string): string {
  // The file is editable, so only known statuses reach the markup.
  const status: Plan["status"] = busy ? "approved" : Object.hasOwn(STATUS_LABEL, plan.status) ? plan.status : "failed";
  const created = new Date(plan.createdAt);
  const decided = plan.decidedAt && plan.status !== "pending" ? ` · decided ${esc(ago(plan.decidedAt))}` : "";
  const results = plan.results?.length
    ? `<h2>Result</h2><ul class="results">${plan.results
        .map((r) => `<li class="${r.ok ? "ok" : "bad"}"><span class="mark">${r.ok ? "✓" : "✗"}</span>${esc(r.message)}</li>`)
        .join("")}</ul>`
    : "";
  const actions =
    status === "pending"
      ? `<footer>
  <button id="approve" class="primary" data-fingerprint="${fingerprint}">${prot.length ? "Approve & apply…" : "Approve & apply"}</button>
  <button id="reject" class="secondary">Reject</button>
  <span class="hint">Nothing changes in Flagsmith until you approve.</span>
</footer>`
      : status === "approved"
        ? `<footer><span class="hint">Being applied…</span></footer>`
        : "";
  return `<header>
  <div class="eyebrow">Agent proposal · ${plan.actions.length} change${plan.actions.length === 1 ? "" : "s"}</div>
  <h1>${esc(plan.title)}</h1>
  <div class="meta"><span class="pill ${status}">${STATUS_LABEL[status]}</span>
    <span>from <code>${esc(plan.source)}</code></span>
    <span title="${esc(created.toLocaleString())}">proposed ${esc(ago(plan.createdAt))}</span>${decided}</div>
</header>
${prot.length && decidable(plan) ? `<div class="banner warn">⚠ Changes protected environment${prot.length === 1 ? "" : "s"}: <strong>${prot.map(esc).join(", ")}</strong>. You'll be asked to confirm.</div>` : ""}
${plan.error ? `<div class="banner bad">${esc(plan.error)}</div>` : ""}
<section><h2>Why</h2><p>${esc(plan.reason)}</p></section>
<section class="card"><h2>What changes</h2>${renderMarkdown(plan.preview)}</section>
${plan.evidence ? `<section><details open><summary>Evidence</summary><pre>${esc(plan.evidence)}</pre></details></section>` : ""}
${results}
<p class="id">Plan <code>${esc(plan.id)}</code></p>
${actions}`;
}

function page(webview: vscode.Webview, body: string): string {
  const nonce = randomBytes(16).toString("base64");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); max-width: 820px; margin: 0 auto; padding: 24px 24px 96px; line-height: 1.5; }
  .eyebrow { text-transform: uppercase; letter-spacing: .06em; font-size: 11px; color: var(--vscode-descriptionForeground); }
  h1 { font-size: 1.6em; font-weight: 600; margin: 4px 0 8px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--vscode-descriptionForeground); margin: 24px 0 8px; font-weight: 600; }
  h3, h4, h5 { margin: 16px 0 6px; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; color: var(--vscode-descriptionForeground); }
  .pill { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--vscode-editor-background); background: var(--vscode-descriptionForeground); }
  .pill.pending { background: var(--vscode-charts-yellow); }
  .pill.approved { background: var(--vscode-charts-blue); }
  .pill.applied { background: var(--vscode-testing-iconPassed); }
  .pill.failed { background: var(--vscode-errorForeground); }
  .banner { margin: 16px 0 0; padding: 10px 14px; border-radius: 6px; border-left: 3px solid; }
  .banner.warn { border-color: var(--vscode-editorWarning-foreground); background: color-mix(in srgb, var(--vscode-editorWarning-foreground) 12%, transparent); }
  .banner.bad { border-color: var(--vscode-errorForeground); background: color-mix(in srgb, var(--vscode-errorForeground) 12%, transparent); }
  .card { background: var(--vscode-textBlockQuote-background, color-mix(in srgb, var(--vscode-foreground) 5%, transparent)); border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 4px 18px 12px; }
  ul { padding-left: 20px; margin: 6px 0; }
  li { margin: 3px 0; }
  li > ul { color: var(--vscode-descriptionForeground); }
  code { font-family: var(--vscode-editor-font-family); font-size: .92em; background: color-mix(in srgb, var(--vscode-foreground) 10%, transparent); padding: 1px 5px; border-radius: 4px; }
  pre { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); background: var(--vscode-textCodeBlock-background); padding: 12px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; }
  summary { cursor: pointer; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--vscode-descriptionForeground); font-weight: 600; margin: 24px 0 8px; }
  .results { list-style: none; padding: 0; }
  .results .mark { display: inline-block; width: 20px; font-weight: 700; }
  .results .ok .mark { color: var(--vscode-testing-iconPassed); }
  .results .bad { color: var(--vscode-errorForeground); }
  .id { margin-top: 24px; font-size: 11px; color: var(--vscode-descriptionForeground); }
  footer { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 10px; align-items: center; padding: 14px 24px; background: var(--vscode-editor-background); border-top: 1px solid var(--vscode-panel-border); }
  button { font: inherit; padding: 6px 16px; border-radius: 4px; border: 1px solid var(--vscode-button-border, transparent); cursor: pointer; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); font-weight: 600; }
  button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  button:disabled { opacity: .6; cursor: default; }
  .hint { color: var(--vscode-descriptionForeground); font-size: 12px; margin-left: 6px; }
</style></head><body>
${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  for (const type of ["approve", "reject"]) {
    const button = document.querySelector("footer button#" + type);
    button?.addEventListener("click", () => {
      document.querySelectorAll("button").forEach((b) => (b.disabled = true));
      vscode.postMessage({ type, fingerprint: button.dataset.fingerprint });
    });
  }
</script>
</body></html>`;
}
