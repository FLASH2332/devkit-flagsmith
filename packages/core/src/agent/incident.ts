import type { FlagSnapshot } from "../api/types.js";
import type { FlagRef } from "../scanner/scan.js";

export interface IncidentSuspect {
  flag: string;
  /** Higher = more likely culprit. */
  score: number;
  reasons: string[];
}

/** Feature 7: flags most likely behind an incident: changed recently, and referenced in or near the failing files. */
export function incidentSuspects(
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  opts: { files?: string[]; sinceHours?: number; now?: Date } = {},
): IncidentSuspect[] {
  const now = (opts.now ?? new Date()).getTime();
  const sinceMs = (opts.sinceHours ?? 24) * 3_600_000;
  const norm = (p: string) => p.replace(/\\/g, "/");
  const files = (opts.files ?? []).map(norm);
  const dir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
  const out: IncidentSuspect[] = [];
  for (const f of snapshot.flags) {
    let score = 0;
    const reasons: string[] = [];
    const times = [f.lastChange?.at, ...Object.values(f.states).map((s) => s.updatedAt)]
      .filter((t): t is string => !!t)
      .map((t) => Date.parse(t))
      .filter((t) => !Number.isNaN(t));
    const latest = times.length ? Math.max(...times) : undefined;
    if (latest !== undefined && latest <= now && now - latest <= sinceMs) {
      const hours = (now - latest) / 3_600_000;
      score += 5 + 3 * (1 - (now - latest) / sinceMs);
      reasons.push(`changed ${hours < 1 ? "under an hour" : `${Math.round(hours)}h`} ago${f.lastChange?.by ? ` by ${f.lastChange.by}` : ""}`);
    }
    const mine = refs.filter((r) => r.key === f.name);
    const exact = mine.filter((r) => files.some((x) => norm(r.file) === x || x.endsWith(`/${norm(r.file)}`)));
    const near = mine.filter((r) => !exact.includes(r) && files.some((x) => dir(norm(r.file)) === dir(x)));
    if (exact.length) {
      score += 4;
      reasons.push(`referenced in ${[...new Set(exact.map((r) => r.file))].join(", ")}`);
    }
    if (near.length) {
      score += 2;
      reasons.push(`referenced near the failing files (${[...new Set(near.map((r) => r.file))].join(", ")})`);
    }
    if (score > 0) out.push({ flag: f.name, score: Math.round(score * 100) / 100, reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}

export interface RolloutHealth {
  on: number;
  off: number;
  /** on - off */
  delta: number;
  breached: boolean;
  raw: unknown;
}

/**
 * Feature 11: compare a metric for users with the flag on vs off.
 * The endpoint gets `?flag=<flag>&environment=<env>` and returns `{ on: { <metric>: n }, off: { <metric>: n } }`.
 * `breached` when delta > threshold.
 */
export async function rolloutHealth(opts: {
  metricUrl: string;
  flag: string;
  environment: string;
  threshold: number;
  metric?: string;
  fetchImpl?: typeof fetch;
}): Promise<RolloutHealth> {
  const url = new URL(opts.metricUrl);
  url.searchParams.set("flag", opts.flag);
  url.searchParams.set("environment", opts.environment);
  const res = await (opts.fetchImpl ?? fetch)(url.toString());
  if (!res.ok) throw new Error(`Metric endpoint returned ${res.status}`);
  const raw = (await res.json()) as { on?: Record<string, number>; off?: Record<string, number> };
  const metric = opts.metric ?? Object.keys(raw.on ?? {})[0] ?? "error_rate";
  const on = Number(raw.on?.[metric]);
  const off = Number(raw.off?.[metric]);
  if (Number.isNaN(on) || Number.isNaN(off)) throw new Error(`Metric "${metric}" missing from the endpoint response`);
  const delta = on - off;
  return { on, off, delta, breached: delta > opts.threshold, raw };
}
