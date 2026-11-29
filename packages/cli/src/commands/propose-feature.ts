import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import type { Command } from "commander";
import {
  createLlm,
  createPlan,
  projectContext,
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

/** Skeleton paths come from a model: keep only relative, in-repo paths outside .git and .github. */
export function safeSkeletonPath(file: string): string | undefined {
  const p = file.replace(/\\/g, "/");
  if (!p || isAbsolute(p) || p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return undefined;
  const norm = posix.normalize(p);
  const segments = norm.split("/");
  if (norm === "." || segments.includes("..")) return undefined;
  // Windows ignores trailing dots and spaces, so ".git." and ".git " are .git.
  const names = segments.map((s) => s.replace(/[. ]+$/, "").toLowerCase());
  if (names.includes(".git") || names[0] === ".github") return undefined;
  return norm;
}

/**
 * Absolute path to write `rel` under `root`, or a reason it must be skipped: an existing file or symlink at
 * the target, a symlinked path segment, or a parent directory that resolves outside the repo.
 */
export function resolveWritable(root: string, rel: string): { target: string } | { skip: string } {
  const realRoot = realpathSync(root);
  let cur = root;
  for (const seg of rel.split("/")) {
    cur = join(cur, seg);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      break; // from here on nothing exists yet
    }
    if (st.isSymbolicLink()) return { skip: "symlink" };
    if (cur === join(root, ...rel.split("/"))) return { skip: "exists" };
  }
  let dir = dirname(join(root, rel));
  while (true) {
    try {
      const inside = relative(realRoot, realpathSync(dir));
      if (inside.startsWith("..") || isAbsolute(inside) || inside.split(sep)[0] === "..") return { skip: "outside repo" };
      break;
    } catch {
      const up = dirname(dir);
      if (up === dir) return { skip: "outside repo" };
      dir = up;
    }
  }
  return { target: join(root, rel) };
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
      const issueNumber = issue?.replace(/^#/, "");
      if (!opts.file && !(issueNumber && /^\d+$/.test(issueNumber))) fail("Give an issue number or --file <md>.");
      // Load the workspace first: it reads .env, which is where DEVKIT_LLM_* usually live.
      const c = ctx();
      const llm = createLlm();
      if (!llm) {
        const message = "No model configured (set DEVKIT_LLM_API_KEY)";
        return program.opts<GlobalOptions>().json ? console.error(message) : console.log(message);
      }
      const json = program.opts<GlobalOptions>().json;
      // Keep stdout valid JSON with --json: progress goes to stderr.
      const say = json ? console.error : console.log;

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
        input = await fetchIssue(repo ?? fail("No GitHub repo: set github.repo in the config or add an origin remote."), issueNumber!);
      }

      const { snapshot, refs } = await c.load();
      const proposal = await proposeFeature(c.ws, snapshot, llm, input, await projectContext(c.ws, refs));
      if (!proposal) fail("The model returned no usable proposal.");
      if (!json) process.stdout.write(renderFeatureProposal(proposal));
      else if (!opts.apply) printJson(proposal);
      if (!opts.apply) return;

      if (git(c.ws.root, "status", "--porcelain")) fail("Working tree is not clean; commit or stash before --apply.");
      const branch = `feature/${proposal.flag}`;
      const enableIn = snapshot.environments.map((e) => e.name).filter((n) => /^dev/i.test(n) && !c.ws.config.protectedEnvironments.includes(n));
      const plan = createPlan(c.ws, snapshot, refs, {
        title: `Create flag ${proposal.flag}`,
        reason: `Feature request: ${input.title}`,
        source: "cli:propose-feature",
        actions: [{ type: "create_flag", flag: proposal.flag, description: proposal.summary, enableIn }],
      });

      const written: string[] = [];
      const { safe, skipped } = splitSkeleton(proposal.skeleton);
      try {
        git(c.ws.root, "switch", "-c", branch);
        for (const f of safe) {
          const w = resolveWritable(c.ws.root, f.path);
          if ("skip" in w) {
            skipped.push(`${f.file} (${w.skip})`);
            continue;
          }
          mkdirSync(dirname(w.target), { recursive: true });
          writeFileSync(w.target, f.code.endsWith("\n") ? f.code : f.code + "\n", { flag: "wx" });
          written.push(f.path);
          say(pc.green(`wrote ${f.path}`));
        }
      } catch (err) {
        console.error(pc.red(`error: ${(err as Error).message}`));
        console.error(`State: plan ${plan.id} is pending; branch ${branch}; files written: ${written.join(", ") || "none"}.`);
        process.exit(1);
      }
      for (const s of skipped) say(pc.yellow(`skipped ${s}`));
      if (json) printJson({ ...proposal, planId: plan.id, branch, written, skipped });
      say(`On branch ${branch}. Plan ${plan.id} is waiting for approval: ${pc.bold(`devkit plan approve ${plan.id}`)}`);
    });
}
