import type { FlagSnapshot } from "../api/types.js";
import type { Finding } from "../analysis/types.js";
import type { Workspace } from "../config/load.js";

/** Feature 9: check flags against config `conventions` (name pattern, description, owner, max age). Check id "hygiene". */
export function hygieneReport(snapshot: FlagSnapshot, ws: Workspace, opts: { flags?: string[]; now?: Date } = {}): Finding[] {
  void snapshot; void ws; void opts;
  throw new Error("not implemented");
}
