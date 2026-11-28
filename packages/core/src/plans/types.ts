export type PlanStatus = "pending" | "approved" | "applied" | "rejected" | "failed";

export type PlanValue = string | number | boolean | null;

/** One change to Flagsmith. Environments, flags and segments are referred to by name. */
export type PlanAction =
  | { type: "create_flag"; flag: string; description?: string; enableIn?: string[] }
  | { type: "toggle"; flag: string; environment: string; enabled: boolean }
  | { type: "set_value"; flag: string; environment: string; value: PlanValue }
  | { type: "segment_override"; flag: string; environment: string; segment: string; enabled: boolean; value?: PlanValue }
  | { type: "delete_flag"; flag: string }
  | { type: "update_flag"; flag: string; description?: string };

export interface PlanActionResult {
  action: number;
  ok: boolean;
  message: string;
}

/**
 * A change an agent proposed. Agents can only create plans; a human approves and applies them
 * (VS Code or `devkit plan approve`).
 */
export interface Plan {
  id: string;
  title: string;
  /** Why the agent proposes this. */
  reason: string;
  /** Who proposed it, e.g. "mcp:propose_toggle" or "cli:propose-feature". */
  source: string;
  createdAt: string;
  status: PlanStatus;
  actions: PlanAction[];
  /** Markdown: what changes, where, who it affects, code references. */
  preview: string;
  /** Optional supporting data (metrics, readout) shown with the preview. */
  evidence?: string;
  results?: PlanActionResult[];
  error?: string;
  decidedAt?: string;
}

export interface NewPlanInput {
  title: string;
  reason: string;
  source: string;
  actions: PlanAction[];
  evidence?: string;
}
