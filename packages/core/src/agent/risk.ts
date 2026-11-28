import { execFileSync } from "node:child_process";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import { gitChangedFiles } from "../git/git.js";
import type { FlagRef } from "../scanner/scan.js";

export interface RiskFinding {
  /** Workspace-relative path, forward slashes. */
  file: string;
  line?: number;
  /** 0-10. >= 7 counts as error, >= 4 as warning. */
  score: number;
  reasons: string[];
  source: "rules" | "model" | "both";
  suggestedFlag?: string;
  /** An existing flag that already fits this change. */
  existingFlag?: string;
  summary?: string;
  dismissed?: boolean;
}

/** Glob (`**`, `*`, `?`, `{a,b}`) to an anchored RegExp over forward-slash paths. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else out += ".*";
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else if (c === "{") {
      braces++;
      out += "(?:";
    } else if (c === "}" && braces > 0) {
      braces--;
      out += ")";
    } else if (c === "," && braces > 0) out += "|";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Revert/hotfix/rollback commits touching `file` in the last 90 days; 0 when git history is unavailable. */
function incidentCommits(dir: string, file: string): number {
  try {
    const out = execFileSync("git", ["log", "--since=90.days", "--pretty=%s", "--", file], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.split(/\r?\n/).filter((s) => /revert|hotfix|rollback/i.test(s)).length;
  } catch {
    return 0;
  }
}

/**
 * Feature 1 (rules): score changed files vs `base` using config `risk.sensitivePaths`, revert/hotfix
 * commits touching the file in the last 90 days, and whether the change is already behind a flag.
 * `opts.files` overrides the git changed-file list.
 */
export function riskScan(
  ws: Workspace,
  refs: FlagRef[],
  opts: { base: string; snapshot: FlagSnapshot; files?: string[] },
): RiskFinding[] {
  let files = opts.files;
  if (!files) {
    try {
      files = gitChangedFiles(ws.root, opts.base);
    } catch {
      files = [];
    }
  }
  const matchers = ws.config.risk.sensitivePaths.map((g) => ({ g, re: globToRegExp(g) }));
  const flagged = new Set(refs.map((r) => r.file));
  const existing = opts.snapshot.flags.map((f) => f.name);
  const findings: RiskFinding[] = [];
  for (const file of files) {
    // Per-file, not per-hunk: any flag reference in the file counts as "already behind a flag".
    if (flagged.has(file)) continue;
    const reasons: string[] = [];
    let score = 0;
    const hit = matchers.find((m) => m.re.test(file));
    if (hit) {
      score += 6;
      reasons.push(`touches a sensitive path (${hit.g})`);
    }
    const incidents = incidentCommits(ws.root, file);
    if (incidents > 0) {
      score += Math.min(4, incidents * 2);
      reasons.push(`${incidents} revert/hotfix commit${incidents === 1 ? "" : "s"} touched this file in the last 90 days`);
    }
    if (score < 3) continue;
    reasons.push("change is not behind a feature flag");
    findings.push({ file, score: Math.min(10, score), reasons, source: "rules", suggestedFlag: suggestFlagName(file, existing) });
  }
  return findings.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
}

/** Unified diff of the working tree vs the merge base with `base`. */
export function gitDiff(dir: string, base: string): string {
  const run = (args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const mergeBase = run(["merge-base", base, "HEAD"]).trim();
  return run(["diff", mergeBase]);
}

/** Cap a diff for the model; appends "\n[diff trimmed: N chars omitted]". */
export function trimDiff(diff: string, maxChars = 60000): string {
  if (diff.length <= maxChars) return diff;
  return `${diff.slice(0, maxChars)}\n[diff trimmed: ${diff.length - maxChars} chars omitted]`;
}

const SKIP_SEGMENTS = new Set(["src", "lib", "app", "apps", "packages", "source", "index", "main"]);

function snakeWords(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** First free name among `base`, `base_v2`, `base_v3`, ... */
function uniqueName(base: string, existing: string[]): string {
  const taken = new Set(existing);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_v${n}`)) return `${base}_v${n}`;
}

/** snake_case flag name from a path, e.g. src/payments/charge.ts → payments_charge (payments_charge_v2 if taken). */
export function suggestFlagName(file: string, existing: string[]): string {
  const segs = file
    .replace(/\\/g, "/")
    .replace(/\.[^./]+$/, "")
    .split("/")
    .filter(Boolean);
  const kept = segs.filter((s) => !SKIP_SEGMENTS.has(s.toLowerCase()));
  const words = (kept.length ? kept : segs).slice(-2).flatMap(snakeWords);
  let base = words.join("_") || "new_feature";
  if (/^[0-9]/.test(base)) base = `f_${base}`;
  return uniqueName(base, existing);
}

/**
 * Normalize a model-provided flag name to snake_case, avoiding existing names. Tries `fallback` when the
 * name doesn't satisfy `pattern`; returns undefined when no candidate conforms.
 */
export function normalizeFlagName(name: string, existing: string[], pattern: string, fallback = "new_feature"): string | undefined {
  let re: RegExp | undefined;
  try {
    re = new RegExp(pattern);
  } catch {
    re = undefined;
  }
  let base = snakeWords(name).join("_");
  if (/^[0-9]/.test(base)) base = `f_${base}`;
  for (const candidate of [base, fallback]) {
    if (!candidate) continue;
    const unique = uniqueName(candidate, existing);
    if (!re || re.test(unique)) return unique;
  }
  return undefined;
}
