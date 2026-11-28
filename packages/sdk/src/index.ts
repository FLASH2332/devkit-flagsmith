/**
 * @flagsmith-devkit/sdk — feature N2.
 *
 * Resolution order for every flag:
 *   1. .flagsmith-local.json (gitignored, developer machine only; ignored when NODE_ENV=production)
 *   2. Flagsmith environment flags API
 *   3. the default passed by the caller
 *
 * Node only (reads the local file from disk). Zero dependencies.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type FlagValue = boolean | number | string | null;
export type FlagSource = "local" | "flagsmith" | "default";

export interface InitOptions {
  /** Client-side environment key from Flagsmith. */
  environmentKey: string;
  /** Defaults to http://localhost:8000/api/v1 */
  apiUrl?: string;
  /** Directory holding .flagsmith-local.json (default: process.cwd()). */
  root?: string;
  /** Read local overrides even in production (default false). */
  allowLocalInProduction?: boolean;
  fetchImpl?: typeof fetch;
}

interface RemoteFlag {
  enabled: boolean;
  value: FlagValue;
}

export interface DevkitFlags {
  isFeatureEnabled(key: string, fallback?: boolean): boolean;
  getValue<T extends FlagValue = FlagValue>(key: string, fallback?: T): T;
  /** Where a flag's value comes from — handy for debugging and the VS Code indicator. */
  source(key: string): FlagSource;
  /** Keys currently overridden locally. */
  localOverrides(): Record<string, FlagValue>;
  /** Re-fetch remote flags and re-read the local file. */
  refresh(): Promise<void>;
}

const LOCAL_FILE = ".flagsmith-local.json";

function readLocal(root: string): Record<string, FlagValue> {
  const path = join(root, LOCAL_FILE);
  if (!existsSync(path)) return {};
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

async function fetchRemote(opts: InitOptions): Promise<Map<string, RemoteFlag>> {
  const map = new Map<string, RemoteFlag>();
  if (!opts.environmentKey) return map;
  const base = (opts.apiUrl ?? "http://localhost:8000/api/v1").replace(/\/+$/, "");
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${base}/flags/`, { headers: { "X-Environment-Key": opts.environmentKey } });
    if (!res.ok) return map;
    const flags = (await res.json()) as { feature: { name: string }; enabled: boolean; feature_state_value: FlagValue }[];
    for (const f of flags) map.set(f.feature.name, { enabled: f.enabled, value: f.feature_state_value });
  } catch {
    /* offline: fall back to local + defaults */
  }
  return map;
}

export async function initFlags(opts: InitOptions): Promise<DevkitFlags> {
  const root = opts.root ?? process.cwd();
  const useLocal = opts.allowLocalInProduction || process.env.NODE_ENV !== "production";
  let local: Record<string, FlagValue> = {};
  let remote = new Map<string, RemoteFlag>();

  const refresh = async () => {
    local = useLocal ? readLocal(root) : {};
    remote = await fetchRemote(opts);
  };
  await refresh();

  return {
    isFeatureEnabled(key, fallback = false) {
      if (key in local) return Boolean(local[key]);
      return remote.get(key)?.enabled ?? fallback;
    },
    getValue<T extends FlagValue = FlagValue>(key: string, fallback?: T): T {
      if (key in local) return local[key] as T;
      const r = remote.get(key);
      return (r && r.value !== null ? r.value : (fallback ?? null)) as T;
    },
    source(key) {
      if (key in local) return "local";
      return remote.has(key) ? "flagsmith" : "default";
    },
    localOverrides: () => ({ ...local }),
    refresh,
  };
}

/**
 * In-memory flags for tests: no network, no files. `true`/`false` set on/off; any other value
 * means "on with this value". Used by tests from `devkit testgen`.
 */
export function mockFlags(values: Record<string, FlagValue>): DevkitFlags {
  const state = { ...values };
  return {
    isFeatureEnabled: (key, fallback = false) => (key in state ? state[key] !== false && state[key] !== null : fallback),
    getValue: <T extends FlagValue = FlagValue>(key: string, fallback?: T): T =>
      (key in state && typeof state[key] !== "boolean" ? state[key] : (fallback ?? null)) as T,
    source: (key) => (key in state ? "local" : "default"),
    localOverrides: () => ({ ...state }),
    refresh: async () => {},
  };
}
