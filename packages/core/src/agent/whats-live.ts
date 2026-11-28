import { execFileSync } from "node:child_process";
import type { FlagsmithClient } from "../api/client.js";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";

/**
 * Feature 22: "what's live" release notes as markdown. Per environment: flags on, rollout %, segments,
 * last change (audit log when available), plus `git log --since` commits that mention flag keys.
 */
export async function whatsLive(snapshot: FlagSnapshot, ws: Workspace, opts: { since: string; client?: FlagsmithClient }): Promise<string> {
  const lines = [`# What's live (since ${opts.since})`, ""];
  for (const env of snapshot.environments) {
    lines.push(`## ${env.name}`, "");
    const on = snapshot.flags.filter((f) => !f.archived && f.states[env.name]?.enabled);
    if (!on.length) lines.push("Nothing is on.", "");
    for (const f of on) {
      const s = f.states[env.name]!;
      const rollout = s.rolloutPercent === null ? "partial rollout" : `${s.rolloutPercent}%`;
      const seg = s.segments.length ? `, segments: ${s.segments.join(", ")}` : "";
      const last =
        f.lastChange && (!f.lastChange.environment || f.lastChange.environment === env.name)
          ? `, last change ${f.lastChange.at.slice(0, 10)}${f.lastChange.by ? ` by ${f.lastChange.by}` : ""}`
          : "";
      lines.push(`- \`${f.name}\`: ${rollout}${seg}${last}`);
    }
    if (on.length) lines.push("");
  }
  const commits = flagCommits(snapshot, ws.root, opts.since);
  if (commits.length) lines.push("## Merged commits mentioning flags", "", ...commits.map((c) => `- ${c}`), "");
  return lines.join("\n");
}

/** `git log --since` entries whose subject or body mentions a flag key; [] when git is unavailable. */
function flagCommits(snapshot: FlagSnapshot, cwd: string, since: string): string[] {
  try {
    const log = execFileSync("git", ["log", `--since=${since}`, "--pretty=format:%h %ad %s%x1f%b%x1e", "--date=short"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const out: string[] = [];
    for (const entry of log.split("\x1e")) {
      const [head, body = ""] = entry.trim().split("\x1f");
      if (!head) continue;
      const hit = snapshot.flags.filter((f) => head.includes(f.name) || body.includes(f.name)).map((f) => `\`${f.name}\``);
      if (hit.length) out.push(`${head} (${hit.join(", ")})`);
    }
    return out;
  } catch {
    return [];
  }
}
