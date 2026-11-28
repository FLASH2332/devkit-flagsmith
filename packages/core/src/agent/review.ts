import { z } from "zod";
import type { FlagSnapshot } from "../api/types.js";
import type { Finding } from "../analysis/types.js";
import type { Workspace } from "../config/load.js";
import { gitChangedFiles } from "../git/git.js";
import type { LlmClient } from "../llm/client.js";
import type { FlagRef } from "../scanner/scan.js";
import { hygieneReport } from "./hygiene.js";
import { gitDiff, normalizeFlagName, riskScan, trimDiff, type RiskFinding } from "./risk.js";

export interface ReviewResult {
  findings: RiskFinding[];
  hygiene: Finding[];
  usedModel: boolean;
  /** Why the model was skipped or failed, when it was configured. */
  modelError?: string;
}

const ModelReviewSchema = z.object({
  findings: z.array(
    z.object({
      file: z.string(),
      line: z.number().int().positive().optional(),
      score: z.number().min(0).max(10),
      reasons: z.array(z.string()).default([]),
      suggestedFlag: z.string().optional(),
      existingFlag: z.string().optional(),
      summary: z.string().optional(),
      verdict: z.enum(["confirm", "drop", "add"]),
    }),
  ),
});

const SYSTEM = `You review a code change for release risk. You get rule-based findings (file, reasons, score 0-10), the diff, and the existing feature flag names.
For each rule finding reply with verdict "confirm" (optionally adjusting score/reasons) or "drop" (false positive). Use verdict "add" for a risky change the rules missed.
Prefer reusing an existing flag (existingFlag) over proposing a new one (suggestedFlag, snake_case).
Reply as JSON: {"findings":[{"file":string,"line"?:number,"score":number,"reasons":string[],"suggestedFlag"?:string,"existingFlag"?:string,"summary"?:string,"verdict":"confirm"|"drop"|"add"}]}`;

const uniq = (xs: string[]) => [...new Set(xs)];

/** Feature 1 + 9: rule-based risk scan and hygiene, refined by the model when one is configured. */
export async function reviewChanges(
  ws: Workspace,
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  opts: { base: string; llm: LlmClient | null; diff?: string },
): Promise<ReviewResult> {
  let files: string[] = [];
  try {
    files = gitChangedFiles(ws.root, opts.base);
  } catch {
    files = [];
  }
  let findings = riskScan(ws, refs, { base: opts.base, snapshot, files });
  const changed = new Set(files);
  const touched = uniq(refs.filter((r) => changed.has(r.file)).map((r) => r.key));
  const hygiene = touched.length ? hygieneReport(snapshot, ws, { flags: touched }) : [];
  if (!opts.llm) return { findings, hygiene, usedModel: false };

  let diff = opts.diff;
  if (diff === undefined) {
    try {
      diff = gitDiff(ws.root, opts.base);
    } catch {
      diff = "";
    }
  }
  const existing = snapshot.flags.map((f) => f.name);
  const user = JSON.stringify({
    ruleFindings: findings.map((f) => ({ file: f.file, reasons: f.reasons, score: f.score })),
    existingFlags: existing,
    diff: trimDiff(diff),
  });
  const reply = await opts.llm.completeJson(SYSTEM, user, ModelReviewSchema, { maxTokens: 2000 });
  if (!reply) return { findings, hygiene, usedModel: false, modelError: opts.llm.lastError ?? "no usable reply" };

  const taken = [...existing];
  const name = (raw: string | undefined, fallback?: string) => {
    if (!raw) return fallback;
    const n = normalizeFlagName(raw, taken, ws.config.conventions.namePattern);
    if (n) taken.push(n);
    return n ?? fallback;
  };
  const byFile = new Map(findings.map((f) => [f.file, f]));
  const dropped = new Set<string>();
  const added: RiskFinding[] = [];
  const known = new Set([...files, ...refs.map((r) => r.file)]);
  for (const m of reply.findings) {
    if (!known.has(m.file)) continue; // hallucinated or out-of-tree path
    const rule = byFile.get(m.file);
    const existingFlag = m.existingFlag && existing.includes(m.existingFlag) ? m.existingFlag : undefined;
    if (m.verdict === "drop") {
      if (rule) dropped.add(m.file);
    } else if (rule) {
      if (dropped.has(m.file)) continue;
      rule.source = "both";
      rule.score = m.score;
      rule.reasons = uniq([...rule.reasons, ...m.reasons]);
      if (m.line) rule.line = m.line;
      if (m.summary) rule.summary = m.summary;
      if (existingFlag) rule.existingFlag = existingFlag;
      if (m.suggestedFlag) rule.suggestedFlag = name(m.suggestedFlag, rule.suggestedFlag);
    } else if (m.verdict === "add") {
      added.push({
        file: m.file,
        line: m.line,
        score: m.score,
        reasons: m.reasons,
        source: "model",
        suggestedFlag: existingFlag ? undefined : name(m.suggestedFlag),
        existingFlag,
        summary: m.summary,
      });
    }
  }
  findings = [...findings.filter((f) => !dropped.has(f.file)), ...added].sort((a, b) => b.score - a.score);
  return { findings, hygiene, usedModel: true };
}

const BADGE = { rules: "rules", model: "model", both: "rules+model" } as const;

/** Markdown for PR comments / CLI. With `approveHint`, ends each finding with `/flag approve <name>`. */
export function renderReviewMarkdown(r: ReviewResult, opts: { approveHint?: boolean } = {}): string {
  const lines = ["## Flag risk review", ""];
  lines.push(r.usedModel ? "Model: used" : r.modelError ? `Model: failed (${r.modelError})` : "Model: not configured", "");
  const shown = r.findings.filter((f) => !f.dismissed);
  if (!shown.length) lines.push("No risky unflagged changes found.", "");
  for (const f of shown) {
    const where = f.line ? `${f.file}:${f.line}` : f.file;
    lines.push(`- **${where}** (risk ${f.score}/10) [${BADGE[f.source]}]`);
    if (f.summary) lines.push(`  - ${f.summary}`);
    for (const reason of f.reasons) lines.push(`  - ${reason}`);
    if (f.existingFlag) lines.push(`  - Existing flag \`${f.existingFlag}\` already fits this change.`);
    else if (f.suggestedFlag) {
      lines.push(`  - Suggested flag: \`${f.suggestedFlag}\`${opts.approveHint ? `. Reply /flag approve ${f.suggestedFlag} to create it` : ""}`);
    }
  }
  if (r.hygiene.length) {
    lines.push("", "### Flag hygiene", "");
    for (const h of r.hygiene) lines.push(`- ${h.severity}${h.flag ? ` \`${h.flag}\`` : ""}: ${h.message}`);
  }
  return lines.join("\n").trimEnd() + "\n";
}
