import * as vscode from "vscode";
import { dashboardFlagUrl, findTypos, suggestKeys } from "@flagsmith-devkit/core";
import { ago, daysUntil, type FlagStore } from "../state.js";

export const cmdLink = (command: string, args: unknown[]) =>
  `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;

/** One "change to X" link per close match; the command confirms before editing. */
const typoLinks = (key: string, suggestions: string[]) =>
  suggestions.map((to) => `[$(wand) Change to ${to} everywhere](${cmdLink("flagsmithDevkit.fixTypos", [key, to])})`).join(" · ");

/** Feature 4: hover a flag key to see its state in every environment, with quick actions. */
export function registerHover(store: FlagStore): vscode.Disposable {
  return vscode.languages.registerHoverProvider({ scheme: "file" }, {
    provideHover(doc, pos) {
      const ref = store.keyAt(doc, pos);
      if (!ref || !store.snapshot || !store.ws) return;
      const md = new vscode.MarkdownString(undefined, true);
      md.isTrusted = true;
      md.supportHtml = false;
      const flag = store.flag(ref.key);

      if (!flag) {
        md.appendMarkdown(`**$(error) \`${ref.key}\` is not a Flagsmith flag**\n\n`);
        const suggestions = suggestKeys(ref.key, store.keys());
        if (suggestions.length) {
          md.appendMarkdown(`Possible typo. Did you mean ${suggestions.map((s) => `\`${s}\``).join(" or ")}?\n\n`);
          if (ref.kind === "call") md.appendMarkdown(`${typoLinks(ref.key, suggestions)}\n\n`);
        } else md.appendMarkdown("No flag has a similar name.\n\n");
        md.appendMarkdown(`[$(add) Create \`${ref.key}\` in Flagsmith](${cmdLink("flagsmithDevkit.createFlag", [ref.key])})`);
        return new vscode.Hover(md, store.refRange(ref));
      }

      md.appendMarkdown(`**$(flag) ${flag.name}**`);
      if (flag.description) md.appendMarkdown(`: ${flag.description}`);
      md.appendMarkdown("\n\n| Environment | State | Rollout | Value | Segment overrides | Changed |\n|---|---|---|---|---|---|\n");
      for (const env of store.envNames) {
        const s = flag.states[env];
        const current = env === store.env ? " ◀" : "";
        if (!s) {
          md.appendMarkdown(`| ${env}${current} | — | | | | |\n`);
          continue;
        }
        const state = s.enabled ? "$(pass-filled) on" : "$(circle-slash) off";
        const rollout = s.rolloutPercent === null ? "targeted" : `${s.rolloutPercent}%`;
        const value = s.value === null || s.value === "" ? "" : `\`${String(s.value)}\``;
        md.appendMarkdown(`| ${env}${current} | ${state} | ${rollout} | ${value} | ${s.segments.join(", ")} | ${ago(s.updatedAt)} |\n`);
      }

      const [typo] = ref.kind === "call" ? findTypos(store.snapshot.flags, [flag.name]) : [];
      if (typo) {
        md.appendMarkdown(
          `\n$(warning) **Possible typo.** \`devkit init\` created this flag and it is off everywhere.\n\n${typoLinks(flag.name, typo.suggestions)}\n`,
        );
      }

      const local = store.local[flag.name];
      if (local !== undefined) {
        md.appendMarkdown(`\n$(beaker) **Local override:** \`${JSON.stringify(local)}\` (from .flagsmith-local.json)\n`);
      }
      const meta = store.meta.get(flag.name);
      if (meta?.owners.length || meta?.expires) {
        const parts: string[] = [];
        if (meta.owners.length) parts.push(`$(person) owner ${meta.owners.join(", ")}`);
        if (meta.expires) {
          const days = daysUntil(meta.expires);
          parts.push(`$(watch) expires ${meta.expires}${days < 0 ? " **(expired)**" : days <= 7 ? ` (in ${days}d)` : ""}`);
        }
        md.appendMarkdown(`\n${parts.join(" · ")}\n`);
      }
      const health = store.health.get(flag.name);
      if (health) {
        md.appendMarkdown(
          `\n${health.ageDays}d old · ${health.refCount} ref${health.refCount === 1 ? "" : "s"} in ${health.fileCount} file${health.fileCount === 1 ? "" : "s"} · **${health.verdict}**`,
        );
        if (flag.owners.length) md.appendMarkdown(` · owners: ${flag.owners.join(", ")}`);
        if (flag.lastChange) md.appendMarkdown(` · last changed ${ago(flag.lastChange.at)}${flag.lastChange.by ? ` by ${flag.lastChange.by}` : ""}`);
        md.appendMarkdown("\n");
      }

      const env = store.environment();
      const on = flag.states[store.env]?.enabled;
      md.appendMarkdown(
        [
          `\n[$(sync) Turn ${on ? "off" : "on"} in ${store.env}](${cmdLink("flagsmithDevkit.toggleFlag", [flag.name, store.env])})`,
          `[$(beaker) Override locally](${cmdLink("flagsmithDevkit.setLocalOverride", [flag.name])})`,
          `[$(references) Usages](${cmdLink("flagsmithDevkit.findUsages", [flag.name])})`,
          `[$(beaker) Generate tests](${cmdLink("flagsmithDevkit.generateTests", [flag.name])})`,
          `[$(rocket) Start experiment](${cmdLink("flagsmithDevkit.createExperiment", [flag.name])})`,
          `[$(link-external) Open in Flagsmith](${dashboardFlagUrl(store.ws, env?.apiKey, flag.id)})`,
        ].join(" · "),
      );
      return new vscode.Hover(md, store.refRange(ref));
    },
  });
}
