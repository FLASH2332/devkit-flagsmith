import type { FlagSnapshot } from "../api/types.js";
import type { Finding } from "../analysis/types.js";
import type { Workspace } from "../config/load.js";
import type { LlmClient } from "../llm/client.js";
import type { FlagRef } from "../scanner/scan.js";
import type { RiskFinding } from "./risk.js";

export interface ReviewResult {
  findings: RiskFinding[];
  hygiene: Finding[];
  usedModel: boolean;
  /** Why the model was skipped or failed, when it was configured. */
  modelError?: string;
}

/** Feature 1 + 9: rule-based risk scan and hygiene, refined by the model when one is configured. */
export async function reviewChanges(
  ws: Workspace,
  snapshot: FlagSnapshot,
  refs: FlagRef[],
  opts: { base: string; llm: LlmClient | null; diff?: string },
): Promise<ReviewResult> {
  void ws; void snapshot; void refs; void opts;
  throw new Error("not implemented");
}

/** Markdown for PR comments / CLI. With `approveHint`, ends each finding with `/flag approve <name>`. */
export function renderReviewMarkdown(r: ReviewResult, opts: { approveHint?: boolean } = {}): string {
  void r; void opts;
  throw new Error("not implemented");
}
