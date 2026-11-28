import type { FlagsmithClient } from "./client.js";
import type { ApiAuditLog, FlagChange } from "./types.js";

const FEATURE_LOG = /feature:\s*([A-Za-z0-9_.\-]+)/i;

/**
 * Latest change per flag from the project audit log.
 * On self-hosted open-source Flagsmith (free plan) the API shows 0 days of history, so this returns
 * an empty map; on SaaS or licensed instances it returns who changed each flag and when.
 */
export async function fetchLastChanges(client: FlagsmithClient, projectId: number): Promise<Map<string, FlagChange>> {
  const changes = new Map<string, FlagChange>();
  let logs: ApiAuditLog[];
  try {
    const page = await client.request<{ results: ApiAuditLog[] } | ApiAuditLog[]>("GET", `/projects/${projectId}/audit/?page_size=200`);
    logs = Array.isArray(page) ? page : page.results;
  } catch {
    return changes;
  }
  for (const log of logs) {
    const key = FEATURE_LOG.exec(log.log)?.[1];
    if (!key || changes.has(key)) continue; // newest first
    const by =
      log.author?.email ??
      (typeof log.master_api_key === "string" ? log.master_api_key : log.master_api_key?.name) ??
      null;
    const environment = typeof log.environment === "object" && log.environment ? (log.environment.name ?? null) : null;
    changes.set(key, { by, at: log.created_date, environment });
  }
  return changes;
}
