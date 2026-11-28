import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix } from "node:path";
import type { Command } from "commander";
import {
  createLlm,
  createPlan,
  proposeFeature,
  renderFeatureProposal,
  repoFromRemote,
  type FeatureProposal,
  type IssueInput,
} from "@flagsmith-devkit/core";
import type { Context, GlobalOptions } from "../context.js";
import { fail, pc, printJson } from "../output/format.js";

type SkeletonFile = FeatureProposal["skeleton"][number];

/** Split a markdown file: first line is the title (leading # stripped), the rest is the body. */
export function parseIssueFile(text: string): IssueInput {
  const [first = "", ...rest] = text.split(/\r?\n/);
  return { title: first.replace(/^#+\s*/, "").trim(), body: rest.join("\n").trim() };
}

/** Skeleton paths come from a model: keep only relative, in-repo, non-workflow paths. */
export function safeSkeletonPath(file: string): string | undefined {
  const p = file.replace(/\\/g, "/");
  if (!p || isAbsolute(p) || p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return undefined;
  const norm = posix.normalize(p);
  if (norm === "." || norm.split("/").includes("..") || norm.startsWith(".github/")) return undefined;
  return norm;
}

export function splitSkeleton(files: SkeletonFile[]): { safe: (SkeletonFile & { path: string })[]; skipped: string[] } {
  const safe: (SkeletonFile & { path: string })[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    const path = safeSkeletonPath(f.file);
    if (path) safe.push({ ...f, path });
    else skipped.push(f.file);
  }
  return { safe, skipped };
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

async function fetchIssue(repo: string, n: string): Promise<IssueInput> {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "flagsmith-devkit" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com/repos/${repo}/issues/${n}`, { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} fetching ${repo}#${n}: ${(await res.text()).slice(0, 200)}`);
  const i = (await res.json()) as { number: number; title: string; body?: string | null };
  return { number: i.number, title: i.title, body: i.body ?? "" };
}

export function registerProposeFeature(program: Command, ctx: () => Context) {
  program
    .command("propose-feature [issue]")
    .description("Propose a flag, rollout and code skeleton for a feature request (needs a model)")
    .option("--file <md>", "read the request from a markdown file (first line = title)")
    .option("--apply", "create a pending create_flag plan and write skeleton files on branch feature/<flag>")
    .action(async (issue: string | undefined, opts: { file?: string; apply?: boolean }) => {
      if (!issue && !opts.file) fail("Give an issue number or --file <md>.");
      const c = ctx();
      const llm = createLlm();
      if (!llm) return console.log("No model configured (set DEVKIT_LLM_API_KEY)");

      let input: IssueInput;
      if (opts.file) input = parseIssueFile(readFileSync(opts.file, "utf8"));
      else {
        let repo = c.ws.config.github.repo;
        if (!repo) {
          try {
            repo = repoFromRemote(git(c.ws.root, "remote", "get-url", "origin"));
          } catch {
            /* no remote */
          }
        }
        input = await fetchIssue(
          repo ?? fail("No GitHub repo: set github.repo in the config or add an origin remote."),
          issue!.replace(/^#/, ""),
        );
      }

      const { snapshot, refs } = await c.load();
      const proposal = await proposeFeature(c.ws, snapshot, llm, input);
      if (!proposal) fail("The model returned no usable proposal.");
      if (program.opts<GlobalOptions>().json) printJson(proposal);
      else process.stdout.write(renderFeatureProposal(proposal));
      if (!opts.apply) return;

      if (git(c.ws.root, "status", "--porcelain")) fail("Working tree is not clean; commit or stash before --apply.");
      const branch = `feature/${proposal.flag}`;
      git(c.ws.root, "switch", "-c", branch);

      const enableIn = snapshot.environments.map((e) => e.name).filter((n) => /^dev/i.test(n));
      const plan = createPlan(c.ws, snapshot, refs, {
        title: `Create flag ${proposal.flag}`,
        reason: `Feature request: ${input.title}`,
        source: "cli:propose-feature",
        actions: [{ type: "create_flag", flag: proposal.flag, description: proposal.summary, enableIn }],
      });

      const { safe, skipped } = splitSkeleton(proposal.skeleton);
      for (const f of safe) {
        const target = join(c.ws.root, f.path);
        if (existsSync(target)) {
          skipped.push(`${f.file} (exists)`);
          continue;
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, f.code.endsWith("\n") ? f.code : f.code + "\n");
        console.log(pc.green(`wrote ${f.path}`));
      }
      for (const s of skipped) console.log(pc.yellow(`skipped ${s}`));
      console.log(`On branch ${branch}. Plan ${plan.id} is waiting for approval: ${pc.bold(`devkit plan approve ${plan.id}`)}`);
    });
}
