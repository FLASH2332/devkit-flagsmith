import { execFileSync } from "node:child_process";
import { relative } from "node:path";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Repository root containing `dir`. */
export function gitRoot(dir: string): string {
  return git(dir, ["rev-parse", "--show-toplevel"]).trim();
}

/** Files changed between `base` (merge base) and the working tree, relative to `dir`. Outside files are dropped. */
export function gitChangedFiles(dir: string, base: string): string[] {
  const root = gitRoot(dir);
  const mergeBase = git(dir, ["merge-base", base, "HEAD"]).trim();
  const out = git(dir, ["diff", "--name-only", mergeBase]);
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((f) => relative(dir, `${root}/${f}`).replace(/\\/g, "/"))
    .filter((f) => !f.startsWith(".."));
}

/** Content of `file` (relative to `dir`) at the merge base with `base`, or undefined if it didn't exist. */
export function gitFileAtBase(dir: string, base: string, file: string): string | undefined {
  const root = gitRoot(dir);
  const mergeBase = git(dir, ["merge-base", base, "HEAD"]).trim();
  const path = relative(root, `${dir}/${file}`).replace(/\\/g, "/");
  try {
    return git(dir, ["show", `${mergeBase}:${path}`]);
  } catch {
    return undefined;
  }
}
