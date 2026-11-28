import type { FlagsmithClient } from "../api/client.js";
import type { ApiSegment, FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";

export interface FlagExplanation {
  flag: string;
  environment: string;
  identifier: string;
  identityFound: boolean;
  enabled: boolean;
  value: unknown;
  decidedBy: "identity_override" | "segment" | "environment_default";
  segment?: string;
  /** Evaluation trace in order, one plain sentence per step. */
  steps: string[];
  /** What would flip the result (e.g. "remove the identity override", "set trait plan=pro"). */
  whatWouldChange: string[];
}

export interface ExplainOptions {
  flag: string;
  environment: string;
  identifier: string;
  /** Extra or overriding traits to evaluate with (what-if). */
  traits?: Record<string, unknown>;
}

/** Feature 5: why does this identity get this flag value? (identity override → segment overrides by priority → env default) */
export async function explainFlagForIdentity(
  client: FlagsmithClient,
  snapshot: FlagSnapshot,
  ws: Workspace,
  opts: ExplainOptions,
): Promise<FlagExplanation> {
  void client; void snapshot; void ws; void opts;
  throw new Error("not implemented");
}

/** Does `traits` match `segment`? `hashKey` is the identity key used for PERCENTAGE_SPLIT / MODULO bucketing. */
export function evaluateSegment(segment: ApiSegment, traits: Record<string, unknown>, hashKey: string): boolean {
  void segment; void traits; void hashKey;
  throw new Error("not implemented");
}
