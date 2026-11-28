import { z } from "zod";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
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

/** Feature 8: model proposes a flag, rollout and code skeleton for a feature request. Null without a usable reply. */
export async function proposeFeature(ws: Workspace, snapshot: FlagSnapshot, llm: LlmClient, issue: IssueInput): Promise<FeatureProposal | null> {
  const existing = snapshot.flags.map((f) => f.name);
  const system = `You plan the flagged rollout of a feature request. Propose one new feature flag (snake_case, matching ${ws.config.conventions.namePattern}, not one of the existing names), ordered rollout steps across environments (${snapshot.environments.map((e) => e.name).join(", ")}), a short code skeleton that gates the feature behind the flag, and risks.
Reply as JSON: {"flag":string,"summary":string,"rollout":string[],"skeleton":[{"file":string,"language":string,"code":string}],"risks":string[]}`;
  const user = JSON.stringify({ title: issue.title, body: issue.body.slice(0, 8000), existingFlags: existing });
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
