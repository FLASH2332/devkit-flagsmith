import * as core from "@actions/core";
import * as github from "@actions/github";
import { wrapWithModel, type FeatureProposal, type LlmClient, type Workspace } from "@flagsmith-devkit/core";
import { MARKER } from "./comment.js";
import { decodeData, replaceData, repoPath, type ReviewData } from "./data.js";
import { FEATURE_MARKER } from "./feature-issue.js";
import {
  createBranch,
  createDevFlag,
  defaultBranch,
  branchCleanupNote,
  deleteBranch,
  findComment,
  getFile,
  matchesNamePattern,
  putFile,
  reply,
  type Octokit,
} from "./gh.js";

export interface FlagCommand {
  verb: "approve" | "reject";
  flag: string;
}

const COMMAND_RE = /^\/flag\s+(approve|reject)\s+([A-Za-z0-9_.-]+)\s*$/m;

/** First `/flag approve|reject <name>` line in a comment, or null. */
export function parseFlagCommand(body: string): FlagCommand | null {
  const m = COMMAND_RE.exec(body ?? "");
  return m ? { verb: m[1] as FlagCommand["verb"], flag: m[2]! } : null;
}

/** Only owners, org members and collaborators (write access) may run `/flag` commands. */
export function canApprove(association: string): boolean {
  return ["OWNER", "MEMBER", "COLLABORATOR"].includes((association ?? "").toUpperCase());
}

/** Skeleton path with backslashes turned into slashes and leading "./" removed. */
export function normalizeSkeletonPath(file: string): string {
  return file.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
}

/** A model-proposed skeleton path we are willing to write: relative, no `..`, not under .github (any case). */
export function safeSkeletonPath(file: string): boolean {
  const p = normalizeSkeletonPath(file);
  const segs = p.toLowerCase().split("/");
  return !!p && !p.startsWith("/") && !/^[a-z]:/i.test(p) && !segs.includes("..") && segs[0] !== ".github";
}

/** `flag-command` mode: handles `/flag approve|reject <name>` comments on PRs and issues. */
export async function runFlagCommand(ws: Workspace, gh: Octokit, llm: LlmClient | null, dir: string): Promise<void> {
  const { comment, issue } = github.context.payload;
  if (!comment || !issue) {
    core.info("Not an issue_comment event; nothing to do.");
    return;
  }
  const cmd = parseFlagCommand(comment.body ?? "");
  if (!cmd) {
    core.info("No /flag command in the comment.");
    return;
  }
  const n = issue.number as number;
  const user = comment.user?.login ?? "someone";
  if (!canApprove(comment.author_association)) {
    await reply(gh, n, `@${user} only repository owners, members and collaborators can run \`/flag\` commands.`);
    return;
  }
  const isPr = !!issue.pull_request;

  if (cmd.verb === "reject") {
    if (isPr) await dismissSuggestion(gh, n, cmd.flag, user);
    await reply(gh, n, `Dismissed the suggestion for \`${cmd.flag}\`. No flag was created.`);
    return;
  }

  const pattern = ws.config.conventions.namePattern;
  const valid = matchesNamePattern(cmd.flag, pattern);
  if (valid === "invalid-pattern") {
    await reply(
      gh,
      n,
      `The naming rule \`${pattern}\` (conventions.namePattern) is not a valid regular expression, so no flag was created. Fix the config first.`,
    );
    return;
  }
  if (!valid) {
    await reply(gh, n, `\`${cmd.flag}\` doesn't match the naming rule \`${pattern}\`. Nothing was created.`);
    return;
  }

  const description = `${isPr ? "PR" : "Issue"} #${n}: ${issue.title ?? ""}`.slice(0, 200);
  const result = await createDevFlag(ws, cmd.flag, description);
  const created = result.created
    ? `Created flag \`${cmd.flag}\` (on in ${result.enabledIn.length ? result.enabledIn.join(", ") : "no environment"}, off elsewhere).`
    : `Flag \`${cmd.flag}\` already exists in Flagsmith; reusing it.`;

  if (isPr) await approveOnPr(gh, llm, n, cmd.flag, created);
  else await approveOnIssue(gh, n, issue.title ?? "", cmd.flag, created, dir);
}

/** Mark the suggestion as dismissed in the sticky check comment. */
async function dismissSuggestion(gh: Octokit, n: number, flag: string, user: string): Promise<void> {
  const sticky = await findComment(gh, n, MARKER);
  if (!sticky?.body) return;
  const data = decodeData<ReviewData>(sticky.body);
  let body = sticky.body.split(`Reply /flag approve ${flag} to create it`).join(`Dismissed by @${user}`);
  if (data) body = replaceData(body, { ...data, dismissed: [...new Set([...data.dismissed, flag])] });
  const { owner, repo } = github.context.repo;
  await gh.rest.issues.updateComment({ owner, repo, comment_id: sticky.id, body });
}

async function approveOnPr(gh: Octokit, llm: LlmClient | null, n: number, flag: string, created: string): Promise<void> {
  if (!llm) {
    await reply(gh, n, `${created}\n\nNo model is configured, so wrap the change from your editor (MCP \`wrap_risky_changes\` prompt).`);
    return;
  }
  const { owner, repo } = github.context.repo;
  const { data: pr } = await gh.rest.pulls.get({ owner, repo, pull_number: n });
  if (pr.head.repo?.full_name !== pr.base.repo.full_name) {
    await reply(gh, n, `${created}\n\nThis PR comes from a fork, so DevKit won't push to it. Wrap the change from your editor.`);
    return;
  }
  const data = decodeData<ReviewData>((await findComment(gh, n, MARKER))?.body);
  const finding = data?.findings.find((f) => f.suggestedFlag === flag || f.existingFlag === flag);
  if (!data || !finding) {
    await reply(gh, n, `${created}\n\nNo risk finding suggested \`${flag}\`, so nothing was wrapped automatically.`);
    return;
  }
  // Read the file through the API at the PR head; PR code is never checked out or run.
  const path = repoPath(data.dir, finding.file);
  const file = await getFile(gh, path, pr.head.ref);
  if (!file) {
    await reply(gh, n, `${created}\n\nCouldn't read \`${path}\` on \`${pr.head.ref}\`; wrap it from your editor.`);
    return;
  }
  const wrapped = await wrapWithModel(llm, { path, content: file.content }, finding, flag);
  if (!wrapped) {
    await reply(gh, n, `${created}\n\nThe model couldn't wrap \`${path}\` (${llm.lastError ?? "no usable reply"}); wrap it from your editor.`);
    return;
  }
  const url = await putFile(gh, path, wrapped, pr.head.ref, `feat(flags): wrap ${path} behind ${flag}`, file.sha);
  await reply(gh, n, `${created}\n\nWrapped \`${path}\` behind \`${flag}\`${url ? ` in ${url}` : ""}. Review the commit before merging.`);
}

async function approveOnIssue(gh: Octokit, n: number, title: string, flag: string, created: string, dir: string): Promise<void> {
  const proposal = decodeData<FeatureProposal>((await findComment(gh, n, FEATURE_MARKER))?.body);
  if (!proposal) {
    await reply(gh, n, `${created}\n\nNo feature proposal found on this issue, so no draft PR was opened.`);
    return;
  }
  const { owner, repo } = github.context.repo;
  const base = await defaultBranch(gh);
  const branch = `feature/${flag}`;
  if (!(await createBranch(gh, branch, base.sha))) {
    await reply(gh, n, `${created}\n\nBranch \`${branch}\` already exists, so no new draft PR was opened.`);
    return;
  }
  const written: string[] = [];
  const skipped: string[] = [];
  try {
    for (const s of proposal.skeleton) {
      const file = normalizeSkeletonPath(s.file);
      const path = repoPath(dir, file);
      if (!safeSkeletonPath(s.file) || (await getFile(gh, path, branch))) {
        skipped.push(s.file);
        continue;
      }
      // The approver may have picked a different name than the proposal.
      const code = proposal.flag === flag ? s.code : s.code.split(proposal.flag).join(flag);
      await putFile(gh, path, code.endsWith("\n") ? code : `${code}\n`, branch, `feat(${flag}): add skeleton ${file}`);
      written.push(path);
    }
  } catch (err) {
    const removed = await deleteBranch(gh, branch);
    await reply(
      gh,
      n,
      `${created}\n\nWriting the skeleton to \`${branch}\` failed (${(err as Error).message}); ${branchCleanupNote(branch, removed)} and no draft PR was opened.`,
    );
    return;
  }
  if (!written.length) {
    const removed = await deleteBranch(gh, branch);
    await reply(
      gh,
      n,
      `${created}\n\nThe proposal had no new files to write${skipped.length ? ` (skipped ${skipped.join(", ")})` : ""}, so no draft PR was opened${removed ? "" : `; ${branchCleanupNote(branch, false)}`}.`,
    );
    return;
  }
  const body = [
    `Closes #${n}`,
    "",
    `Behind flag \`${flag}\` (on in development only).`,
    ...(proposal.rollout.length ? ["", "### Rollout plan", "", ...proposal.rollout.map((s, i) => `${i + 1}. ${s}`)] : []),
    ...(skipped.length ? ["", `Skipped existing or unsafe paths: ${skipped.map((s) => `\`${s}\``).join(", ")}`] : []),
    "",
    "<sub>Opened by Flagsmith DevKit from the approved proposal</sub>",
  ].join("\n");
  try {
    const { data: pr } = await gh.rest.pulls.create({
      owner,
      repo,
      head: branch,
      base: base.name,
      draft: true,
      title: `Feature: ${title} (behind ${flag})`,
      body,
    });
    await reply(gh, n, `${created}\n\nOpened draft PR ${pr.html_url} with the skeleton on \`${branch}\`.`);
  } catch (err) {
    await reply(gh, n, `${created}\n\nThe skeleton is on \`${branch}\`, but opening the draft PR failed (${(err as Error).message}). Open it by hand.`);
  }
}
