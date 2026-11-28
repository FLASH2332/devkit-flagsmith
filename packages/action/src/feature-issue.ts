import * as core from "@actions/core";
import * as github from "@actions/github";
import { createClient, fetchSnapshot, proposeFeature, renderFeatureProposal, type LlmClient, type Workspace } from "@flagsmith-devkit/core";
import { encodeData } from "./data.js";
import { upsertComment, type Octokit } from "./gh.js";

export const FEATURE_MARKER = "<!-- devkit-feature-proposal -->";

/** `feature-issue` mode: the model proposes a flag, rollout and skeleton on a newly labelled issue. */
export async function runFeatureIssue(ws: Workspace, gh: Octokit, llm: LlmClient | null): Promise<void> {
  const { issue, label } = github.context.payload;
  if (!issue) {
    core.info("Not an issues event; nothing to do.");
    return;
  }
  const wanted = ws.config.github.featureLabel;
  if (label?.name && label.name !== wanted) {
    core.info(`Label "${label.name}" is not "${wanted}"; nothing to do.`);
    return;
  }
  if (!llm) {
    core.info("No model configured; skipping the feature proposal. Plan it from your editor instead.");
    return;
  }
  const snapshot = await fetchSnapshot(createClient(ws), ws.config.projectId);
  const proposal = await proposeFeature(ws, snapshot, llm, { title: issue.title ?? "", body: issue.body ?? "", number: issue.number });
  if (!proposal) {
    core.warning(`The model gave no usable proposal (${llm.lastError ?? "unknown reason"}).`);
    return;
  }
  const body = [FEATURE_MARKER, renderFeatureProposal(proposal, { approveHint: true }), encodeData(proposal)].join("\n");
  await upsertComment(gh, issue.number, FEATURE_MARKER, body);
  core.info(`Proposed flag ${proposal.flag} on issue #${issue.number}.`);
}
