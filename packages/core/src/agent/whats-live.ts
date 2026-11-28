import type { FlagsmithClient } from "../api/client.js";
import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";

/**
 * Feature 22: "what's live" release notes as markdown. Per environment: flags on, rollout %, segments,
 * last change (audit log when available), plus `git log --since` commits that mention flag keys.
 */
export async function whatsLive(snapshot: FlagSnapshot, ws: Workspace, opts: { since: string; client?: FlagsmithClient }): Promise<string> {
  void snapshot; void ws; void opts;
  throw new Error("not implemented");
}
