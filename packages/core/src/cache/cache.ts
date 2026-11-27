import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FlagsmithClient } from "../api/client.js";
import { fetchSnapshot } from "../api/flags.js";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";

export const CACHE_FILE = ".devkit-cache.json";

export interface SnapshotOptions {
  /** Ignore the cache and fetch fresh data. */
  refresh?: boolean;
  /** Override config.cache.ttlSeconds. */
  ttlSeconds?: number;
}

/** Flag snapshot with a small on-disk cache so repeated CLI calls stay fast. */
export async function getSnapshot(ws: Workspace, client: FlagsmithClient, opts: SnapshotOptions = {}): Promise<FlagSnapshot> {
  const path = join(ws.root, CACHE_FILE);
  const ttl = (opts.ttlSeconds ?? ws.config.cache.ttlSeconds) * 1000;
  if (!opts.refresh && ttl > 0 && existsSync(path)) {
    try {
      const cached = JSON.parse(readFileSync(path, "utf8")) as FlagSnapshot;
      const fresh = Date.now() - Date.parse(cached.fetchedAt) < ttl;
      if (fresh && cached.projectId === ws.config.projectId) return cached;
    } catch {
      /* corrupt cache: refetch */
    }
  }
  const snapshot = await fetchSnapshot(client, ws.config.projectId, ws.config.environments);
  try {
    writeFileSync(path, JSON.stringify(snapshot));
  } catch {
    /* read-only checkout (CI): fine */
  }
  return snapshot;
}
