import type { FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";
import type { LlmClient } from "../llm/client.js";
import type { RiskFinding } from "./risk.js";

export interface FeatureProposal {
  flag: string;
  summary: string;
  /** Ordered rollout steps, e.g. ["development: on", "staging: on for team", "production: 10%", ...]. */
  rollout: string[];
  skeleton: { file: string; language: string; code: string }[];
  risks: string[];
}

export interface IssueInput {
  title: string;
  body: string;
  number?: number;
}

/** Feature 8: model proposes a flag, rollout and code skeleton for a feature request. Null without a usable reply. */
export async function proposeFeature(ws: Workspace, snapshot: FlagSnapshot, llm: LlmClient, issue: IssueInput): Promise<FeatureProposal | null> {
  void ws; void snapshot; void llm; void issue;
  throw new Error("not implemented");
}

export function renderFeatureProposal(p: FeatureProposal, opts: { approveHint?: boolean } = {}): string {
  void p; void opts;
  throw new Error("not implemented");
}

/** Feature 1: model wraps the risky change in `file` behind `flag`. Returns the new file content, or null. */
export async function wrapWithModel(
  llm: LlmClient,
  file: { path: string; content: string },
  finding: RiskFinding,
  flag: string,
  callName = "isFeatureEnabled",
): Promise<string | null> {
  void llm; void file; void finding; void flag; void callName;
  throw new Error("not implemented");
}

/** Feature 2: model removes a stale flag from a file, keeping the `keep` branch. Returns new content, or null. */
export async function removeFlagWithModel(
  llm: LlmClient,
  file: { path: string; content: string },
  flag: string,
  keep: "on" | "off",
): Promise<string | null> {
  void llm; void file; void flag; void keep;
  throw new Error("not implemented");
}
