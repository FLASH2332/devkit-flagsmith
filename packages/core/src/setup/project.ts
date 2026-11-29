import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, LOCAL_FILE } from "../config/schema.js";
import { CACHE_FILE } from "../cache/cache.js";
import type { FlagRef } from "../scanner/scan.js";

/** Everything `devkit init` does to a project's files. Nothing here overwrites existing content. */

/** Entries a project should keep out of git. */
export const IGNORE_ENTRIES = [".env", ".flagsmith-devkit/", LOCAL_FILE, CACHE_FILE, ".mcp.json"];

export type PackageManager = "npm" | "yarn" | "pnpm" | "bun";

const append = (current: string, lines: string[]) => `${current}${current && !current.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`;
const readIf = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

/** Add the missing entries to .gitignore. Returns what was added. */
export function addGitignoreEntries(root: string, entries: string[] = IGNORE_ENTRIES): string[] {
  const path = join(root, ".gitignore");
  const current = readIf(path);
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim().replace(/^\//, "").replace(/\/$/, "")));
  const missing = entries.filter((e) => !have.has(e.replace(/\/$/, "")));
  if (missing.length) writeFileSync(path, append(current, missing));
  return missing;
}

/** Add KEY=value lines to the project's .env for keys it doesn't define yet. Returns the keys added. */
export function addEnvValues(root: string, values: Record<string, string>): string[] {
  const path = join(root, ".env");
  const current = readIf(path);
  const missing = Object.keys(values).filter((k) => !new RegExp(`^\\s*${k}\\s*=`, "m").test(current));
  if (missing.length) writeFileSync(path, append(current, missing.map((k) => `${k}=${values[k]}`)));
  return missing;
}

export function detectPackageManager(root: string): PackageManager {
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(root, "yarn.lock"))) return "yarn";
  if (existsSync(join(root, "bun.lockb")) || existsSync(join(root, "bun.lock"))) return "bun";
  return "npm";
}

/** How to run a package.json script with arguments. */
export function runScriptCommand(manager: PackageManager, script: string, args: string): string {
  if (manager === "npm") return `npm run ${script} -- ${args}`;
  return manager === "bun" ? `bun run ${script} ${args}` : `${manager} ${script} ${args}`;
}

/** Add `scripts.<name>` to package.json unless there is no package.json or the script exists. */
export function addPackageScript(root: string, name: string, command: string): boolean {
  const path = join(root, "package.json");
  if (!existsSync(path)) return false;
  const text = readFileSync(path, "utf8");
  const pkg = JSON.parse(text) as { scripts?: Record<string, string> };
  if (pkg.scripts?.[name]) return false;
  pkg.scripts = { ...pkg.scripts, [name]: command };
  const indent = /^[ \t]+/m.exec(text)?.[0] ?? "  ";
  writeFileSync(path, JSON.stringify(pkg, null, indent) + "\n");
  return true;
}

/** Environment names that need the extra approval confirmation: anything starting with "prod". */
export function protectedEnvironmentNames(envNames: string[]): string[] {
  return envNames.filter((n) => /^prod/i.test(n));
}

/** The .flagsmith-devkit.json content for a new project. */
export function buildProjectConfig(opts: { apiUrl: string; projectId: number; environments: string[] }) {
  const prot = protectedEnvironmentNames(opts.environments);
  return {
    apiUrl: opts.apiUrl,
    projectId: opts.projectId,
    environments: opts.environments,
    defaultEnvironment: opts.environments.find((n) => /^dev/i.test(n)) ?? opts.environments[0],
    protectedEnvironments: prot.length ? prot : ["production"],
    scan: {
      exclude: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.venv/**", "**/venv/**", "**/*.generated.*"],
    },
  };
}

/** Write the config if the project has none. Returns false when one already exists. */
export function writeProjectConfig(root: string, config: object): boolean {
  const path = join(root, CONFIG_FILE);
  if (existsSync(path)) return false;
  writeFileSync(path, JSON.stringify(config, null, 2) + "\n");
  return true;
}

/** Point an existing config at another project, keeping every other setting. */
export function setConfigProjectId(root: string, projectId: number): void {
  const path = join(root, CONFIG_FILE);
  const config = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...config, projectId }, null, 2) + "\n");
}

/** Flag keys referenced in code that Flagsmith doesn't have. */
export function missingFlagKeys(refs: FlagRef[], existing: Iterable<string>): { key: string; count: number; file: string; line: number }[] {
  const have = new Set(existing);
  const out = new Map<string, { key: string; count: number; file: string; line: number }>();
  for (const r of refs) {
    if (have.has(r.key)) continue;
    const entry = out.get(r.key);
    if (entry) entry.count++;
    else out.set(r.key, { key: r.key, count: 1, file: r.file, line: r.line });
  }
  return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
}
