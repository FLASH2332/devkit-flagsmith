import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_FILE, LocalOverridesSchema, type LocalOverrides } from "../config/schema.js";

/** Feature N2. Read/write the gitignored .flagsmith-local.json in the workspace root. */
export function localOverridesPath(root: string): string {
  return join(root, LOCAL_FILE);
}

export function readLocalOverrides(root: string): LocalOverrides {
  const path = localOverridesPath(root);
  if (!existsSync(path)) return {};
  try {
    const parsed = LocalOverridesSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function writeLocalOverrides(root: string, overrides: LocalOverrides): void {
  const sorted = Object.fromEntries(Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(localOverridesPath(root), JSON.stringify(sorted, null, 2) + "\n");
}

/** "true"/"false" -> boolean, numeric strings -> number, anything else stays a string. */
export function parseOverrideValue(raw: string): boolean | number | string {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw.trim() !== "" && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}

export function setLocalOverride(root: string, key: string, value: boolean | number | string): LocalOverrides {
  const next = { ...readLocalOverrides(root), [key]: value };
  writeLocalOverrides(root, next);
  return next;
}

export function unsetLocalOverride(root: string, key?: string): LocalOverrides {
  const current = readLocalOverrides(root);
  const next = key === undefined ? {} : Object.fromEntries(Object.entries(current).filter(([k]) => k !== key));
  writeLocalOverrides(root, next);
  return next;
}

/** Make sure .flagsmith-local.json is gitignored. Returns true if .gitignore was changed. */
export function ensureGitignored(root: string): boolean {
  const path = join(root, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (current.split(/\r?\n/).some((l) => l.trim() === LOCAL_FILE)) return false;
  writeFileSync(path, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${LOCAL_FILE}\n`);
  return true;
}
