import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { ZodType } from "zod";
import {
  CONFIG_FILE,
  DEPS_FILE,
  DepsFileSchema,
  DevkitConfigSchema,
  EXPERIMENTS_FILE,
  ExperimentsFileSchema,
  type DepsFile,
  type DevkitConfig,
  type ExperimentsFile,
} from "./schema.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Walk up from `start` until `file` is found. */
export function findUp(file: string, start: string): string | undefined {
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, file);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function parseWith<T>(schema: ZodType<T, any, any>, data: unknown, file: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new ConfigError(`Invalid ${file}:\n${issues}`);
  }
  return result.data;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new ConfigError(`Cannot parse ${path}: ${(err as Error).message}`);
  }
}

function readYaml(path: string): unknown {
  try {
    return parseYaml(readFileSync(path, "utf8")) ?? {};
  } catch (err) {
    throw new ConfigError(`Cannot parse ${path}: ${(err as Error).message}`);
  }
}

/** Minimal .env reader: KEY=value lines, no expansion. Does not override existing process.env. */
export function loadDotEnv(start: string): void {
  const path = findUp(".env", start);
  if (!path) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i.exec(line);
    if (!m || line.trimStart().startsWith("#")) continue;
    const key = m[1]!;
    const value = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/** Parse flags.experiments.yaml text (e.g. from git at the PR base). */
export function parseExperiments(text: string): ExperimentsFile {
  let data: unknown;
  try {
    data = parseYaml(text) ?? {};
  } catch (err) {
    throw new ConfigError(`Cannot parse ${EXPERIMENTS_FILE}: ${(err as Error).message}`);
  }
  return parseWith(ExperimentsFileSchema, data, EXPERIMENTS_FILE);
}

export interface Workspace {
  /** Directory containing .flagsmith-devkit.json. */
  root: string;
  config: DevkitConfig;
  deps: DepsFile;
  experiments: ExperimentsFile;
  adminKey: string | undefined;
  apiUrl: string;
}

/** Locate and load every DevKit config file for the project containing `cwd`. */
export function loadWorkspace(cwd: string = process.cwd()): Workspace {
  const configPath = findUp(CONFIG_FILE, cwd);
  if (!configPath) {
    throw new ConfigError(`No ${CONFIG_FILE} found in ${cwd} or any parent directory.`);
  }
  const root = dirname(configPath);
  loadDotEnv(root);

  const config = parseWith(DevkitConfigSchema, readJson(configPath), CONFIG_FILE);
  const depsPath = join(root, DEPS_FILE);
  const expPath = join(root, EXPERIMENTS_FILE);
  const deps = existsSync(depsPath) ? parseWith(DepsFileSchema, readYaml(depsPath), DEPS_FILE) : { rules: [] };
  const experiments = existsSync(expPath)
    ? parseWith(ExperimentsFileSchema, readYaml(expPath), EXPERIMENTS_FILE)
    : { experiments: [] };

  return {
    root,
    config,
    deps,
    experiments,
    adminKey: process.env.FLAGSMITH_ADMIN_KEY || undefined,
    apiUrl: process.env.FLAGSMITH_API_URL || config.apiUrl,
  };
}

/** Dashboard URL for a flag (best effort; falls back to the project features page). */
export function dashboardFlagUrl(ws: Workspace, envApiKey?: string, flagId?: number): string {
  const base = (ws.config.dashboardUrl ?? ws.apiUrl.replace(/\/api\/v1\/?$/, "")).replace(/\/+$/, "");
  if (envApiKey === undefined) return `${base}/project/${ws.config.projectId}`;
  const q = flagId === undefined ? "" : `?feature=${flagId}`;
  return `${base}/project/${ws.config.projectId}/environment/${envApiKey}/features${q}`;
}
