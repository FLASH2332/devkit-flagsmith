import { readFile } from "node:fs/promises";
import fg from "fast-glob";
import type { DevkitConfig } from "../config/schema.js";
import { FLAG_KEY } from "./patterns.js";
import { GENERATED_TESTS, type FlagRef } from "./scan.js";

/**
 * Feature 11. Ownership and expiry live next to the code, in comments:
 *
 *   // @flag-owner new_checkout @alice
 *   // @expires new_checkout 2026-12-31
 *
 * The key can be left out when the annotation sits on the line of a flag check or within the
 * 3 lines above it:
 *
 *   // @flag-owner @alice @expires 2026-12-31
 *   if (isFeatureEnabled("new_checkout")) { ... }
 */
export interface FlagAnnotation {
  key: string;
  owner?: string;
  expires?: string;
  file: string;
  line: number;
}

const OWNER = new RegExp(`@flag-owner\\s+(?:(${FLAG_KEY})\\s+)?(@?[\\w.\\-@]+)`, "g");
const EXPIRES = new RegExp(`@expires\\s+(?:(${FLAG_KEY})\\s+)?(\\d{4}-\\d{2}-\\d{2})`, "g");
const COMMENT = /(\/\/|#|\/\*|\*|<!--)/;

/** Pure: find annotations in one file. `refs` are that file's flag references (used for keyless annotations). */
export function parseAnnotations(text: string, file: string, refs: FlagRef[]): FlagAnnotation[] {
  const out: FlagAnnotation[] = [];
  const lines = text.split(/\r?\n/);
  const nextKey = (lineNo: number) => refs.find((r) => r.line >= lineNo && r.line <= lineNo + 3)?.key;

  lines.forEach((text, i) => {
    const commentAt = text.search(COMMENT);
    if (commentAt < 0 || !text.includes("@")) return;
    const comment = text.slice(commentAt);
    const lineNo = i + 1;
    const byKey = new Map<string, FlagAnnotation>();
    const get = (key: string | undefined) => {
      const k = key ?? nextKey(lineNo);
      if (!k) return undefined;
      let a = byKey.get(k);
      if (!a) byKey.set(k, (a = { key: k, file, line: lineNo }));
      return a;
    };
    for (const m of comment.matchAll(OWNER)) {
      // "@flag-owner @alice" — the owner regex may swallow the owner as a key; fix that up.
      const [key, owner] = m[2] && m[1] && !m[1].startsWith("@") ? [m[1], m[2]] : [undefined, m[2] ?? m[1]];
      const a = get(key);
      if (a && owner) a.owner = owner;
    }
    for (const m of comment.matchAll(EXPIRES)) {
      const a = get(m[1]);
      if (a) a.expires = m[2];
    }
    out.push(...byKey.values());
  });
  return out;
}

/** Merged view per flag: owners from all annotations, earliest expiry. */
export interface FlagMeta {
  owners: string[];
  expires?: string;
  /** Where the expiry was declared. */
  at?: { file: string; line: number };
}

export function mergeAnnotations(annotations: FlagAnnotation[]): Map<string, FlagMeta> {
  const map = new Map<string, FlagMeta>();
  for (const a of annotations) {
    const meta = map.get(a.key) ?? { owners: [] };
    if (a.owner && !meta.owners.includes(a.owner)) meta.owners.push(a.owner);
    if (a.expires && (!meta.expires || a.expires < meta.expires)) {
      meta.expires = a.expires;
      meta.at = { file: a.file, line: a.line };
    }
    map.set(a.key, meta);
  }
  return map;
}

/** Scan the workspace for annotations (uses the same file globs as the reference scanner). */
export async function scanAnnotations(root: string, config: DevkitConfig, refs: FlagRef[]): Promise<FlagAnnotation[]> {
  const files = await fg(config.scan.include, { cwd: root, ignore: [...config.scan.exclude, GENERATED_TESTS] });
  const refsByFile = new Map<string, FlagRef[]>();
  for (const r of refs) refsByFile.set(r.file, [...(refsByFile.get(r.file) ?? []), r]);
  const results = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(`${root}/${file}`, "utf8");
      return text.includes("@flag-owner") || text.includes("@expires") ? parseAnnotations(text, file, refsByFile.get(file) ?? []) : [];
    }),
  );
  return results.flat();
}
