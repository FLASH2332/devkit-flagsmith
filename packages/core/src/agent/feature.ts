import { readFileSync } from "node:fs";
import { join } from "node:path";
import fg from "fast-glob";
import { z } from "zod";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import { DEFAULT_FUNCTIONS } from "../config/schema.js";
import { GENERATED_TESTS, scanWorkspace, type FlagRef } from "../scanner/scan.js";
import type { LlmClient } from "../llm/client.js";
import { normalizeFlagName, type RiskFinding } from "./risk.js";

export interface FeatureProposal {
  flag: string;
  summary: string;
  /** Ordered rollout steps, e.g. ["development: on", "staging: on for team", "production: 10%", ...]. */
  rollout: string[];
  skeleton: { file: string; language: string; code: string }[];
  risks: string[];
}

export interface IssueInput {
  title: string;
  body: string;
  number?: number;
}

const ProposalSchema = z.object({
  flag: z.string().min(1),
  summary: z.string().default(""),
  rollout: z.array(z.string()).default([]),
  skeleton: z.array(z.object({ file: z.string(), language: z.string().default(""), code: z.string() })).default([]),
  risks: z.array(z.string()).default([]),
});

/** What the model needs to write a skeleton that fits this project instead of a generic one. */
export interface ProjectContext {
  /** Workspace-relative source files (scan.include minus excludes), capped. */
  files: string[];
  /** Real flag checks from the code, at most one per file. */
  flagUsage: { file: string; code: string }[];
  /** Import lines that bring the flag functions into those files. */
  imports: string[];
}

const MAX_CONTEXT_FILES = 100;
const MAX_USAGE_EXAMPLES = 3;

/**
 * Source files, a few real flag checks and their imports, so a proposed skeleton uses the project's own
 * language, layout and flag calls. Never throws: an unreadable workspace gives an empty context.
 */
export async function projectContext(ws: Workspace, refs?: FlagRef[]): Promise<ProjectContext> {
  try {
    const { include, exclude, functions } = ws.config.scan;
    const files = (await fg(include, { cwd: ws.root, ignore: [...exclude, GENERATED_TESTS], dot: false })).sort();
    const found = refs ?? (await scanWorkspace(ws.root, ws.config));
    const usage = new Map<string, string>();
    for (const r of found) {
      if (r.kind === "call" && !usage.has(r.file)) usage.set(r.file, r.snippet);
      if (usage.size >= MAX_USAGE_EXAMPLES) break;
    }
    const fnNames = [...DEFAULT_FUNCTIONS, ...functions];
    const imports = new Set<string>();
    for (const file of usage.keys()) {
      for (const line of readFileSync(join(ws.root, file), "utf8").split(/\r?\n/)) {
        const t = line.trim();
        if (/^(import|from)\s|require\(/.test(t) && fnNames.some((n) => t.includes(n))) imports.add(t);
      }
    }
    return {
      files: files.slice(0, MAX_CONTEXT_FILES),
      flagUsage: [...usage].map(([file, code]) => ({ file, code })),
      imports: [...imports],
    };
  } catch {
    return { files: [], flagUsage: [], imports: [] };
  }
}

/**
 * Feature 8: model proposes a flag, rollout and code skeleton for a feature request. Null without a usable reply.
 * `context` defaults to {@link projectContext} of the workspace; pass it when the refs are already scanned.
 */
export async function proposeFeature(
  ws: Workspace,
  snapshot: FlagSnapshot,
  llm: LlmClient,
  issue: IssueInput,
  context?: ProjectContext,
): Promise<FeatureProposal | null> {
  const existing = snapshot.flags.map((f) => f.name);
  const project = context ?? (await projectContext(ws));
  const system = `You plan the flagged rollout of a feature request. Propose one new feature flag (snake_case, matching ${ws.config.conventions.namePattern}, not one of the existing names), ordered rollout steps across environments (${snapshot.environments.map((e) => e.name).join(", ")}), a short code skeleton that gates the feature behind the flag, and risks.
The skeleton must fit the existing project in "project": use only the languages and frameworks its files use, put new files next to the related existing files, and check the flag exactly like "project.flagUsage" with the same imports as "project.imports". Do not invent directories, frameworks or helper modules the project does not have. A skeleton entry for an existing file shows only the lines to change.
Reply as JSON: {"flag":string,"summary":string,"rollout":string[],"skeleton":[{"file":string,"language":string,"code":string}],"risks":string[]}`;
  const user = JSON.stringify({ title: issue.title, body: issue.body.slice(0, 8000), existingFlags: existing, project });
  const reply = await llm.completeJson(system, user, ProposalSchema, { maxTokens: 2500 });
  if (!reply) return null;
  const flag = normalizeFlagName(reply.flag, existing, ws.config.conventions.namePattern);
  return flag ? { ...reply, flag } : null;
}

export function renderFeatureProposal(p: FeatureProposal, opts: { approveHint?: boolean } = {}): string {
  const lines = ["## Feature flag proposal", "", `Flag: \`${p.flag}\``];
  if (p.summary) lines.push("", p.summary);
  if (p.rollout.length) lines.push("", "### Rollout", "", ...p.rollout.map((s, i) => `${i + 1}. ${s}`));
  for (const s of p.skeleton) lines.push("", `### \`${s.file}\``, "", "```" + s.language, s.code, "```");
  if (p.risks.length) lines.push("", "### Risks", "", ...p.risks.map((r) => `- ${r}`));
  if (opts.approveHint) lines.push("", `Reply /flag approve ${p.flag} to create it`);
  return lines.join("\n") + "\n";
}

const ContentSchema = z.object({ content: z.string().min(1) });

/** Feature 1: model wraps the risky change in `file` behind `flag`. Returns the new file content, or null. */
export async function wrapWithModel(
  llm: LlmClient,
  file: { path: string; content: string },
  finding: RiskFinding,
  flag: string,
  callName = "isFeatureEnabled",
): Promise<string | null> {
  const system = `You edit source files. Wrap the risky change behind the feature flag using ${callName}("${flag}"), keeping the existing behavior as the flag-off path. Change nothing else. Reply as JSON: {"content": "<the complete new file>"}`;
  const user = JSON.stringify({ path: file.path, risks: finding.reasons, line: finding.line, content: file.content });
  const reply = await llm.completeJson(system, user, ContentSchema, { maxTokens: 8000 });
  if (!reply || !reply.content.includes(flag)) return null;
  return reply.content;
}

/** Feature 2: model removes a stale flag from a file, keeping the `keep` branch. Returns new content, or null. */
export async function removeFlagWithModel(
  llm: LlmClient,
  file: { path: string; content: string },
  flag: string,
  keep: "on" | "off",
): Promise<string | null> {
  const system = `You edit source files. Remove the feature flag "${flag}": keep only the code path that runs when the flag is ${keep}, delete the other branch and now-unused imports. Change nothing else. Reply as JSON: {"content": "<the complete new file>"}`;
  const user = JSON.stringify({ path: file.path, content: file.content });
  const reply = await llm.completeJson(system, user, ContentSchema, { maxTokens: 8000 });
  if (!reply || reply.content.includes(flag)) return null;
  return reply.content;
}
