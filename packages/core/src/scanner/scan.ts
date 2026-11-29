import { readFile } from "node:fs/promises";
import fg from "fast-glob";
import type { DevkitConfig } from "../config/schema.js";
import { MEMBER_ACCESS, parseFlagMembers } from "./members.js";
import { ARRAY_CALL, aliasPattern, callPattern, STRING_LITERAL, toConstName } from "./patterns.js";

/** Tests written by `devkit testgen` quote flag calls in comments; never count them as code paths. */
export const GENERATED_TESTS = "**/*.flags.test.*";

export interface FlagRef {
  key: string;
  /** Workspace-relative path with forward slashes. */
  file: string;
  /** 1-based. */
  line: number;
  /** 0-based start column of the key text. */
  column: number;
  /** 0-based end column (exclusive). */
  endColumn: number;
  /** The full source line, trimmed. */
  snippet: string;
  /** `call` = string literal in a flag call; `alias` = generated constant like FLAGS.NEW_CHECKOUT. */
  kind: "call" | "alias";
  /** Enclosing component / class (PascalCase function, const or class), if any. */
  component?: string;
}

const COMPONENT_DECL =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+([A-Z][A-Za-z0-9_]*)|class\s+([A-Z][A-Za-z0-9_]*)|(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:React\.)?(?:memo|forwardRef|async|\(|function|[a-z_]\w*\s*=>))/;

/** Nearest PascalCase function/class/const declared above `lineIdx` (0-based). */
export function enclosingComponent(lines: string[], lineIdx: number): string | undefined {
  for (let i = lineIdx; i >= 0 && i >= lineIdx - 300; i--) {
    const m = COMPONENT_DECL.exec(lines[i]!);
    if (m) return m[1] ?? m[2] ?? m[3];
  }
  return undefined;
}

export interface ScanOptions {
  functions?: string[];
  constName?: string;
  /** Known keys, used to resolve aliases (FLAGS.NEW_CHECKOUT -> new_checkout). */
  knownKeys?: Iterable<string>;
  /** `Name.MEMBER` -> key, from enum and constant definitions (see scanner/members.ts). */
  members?: ReadonlyMap<string, string>;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function position(starts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: offset - starts[lo]! };
}

/** Pure scanner: find flag references in one file's text. */
export function scanText(text: string, file: string, opts: ScanOptions = {}): FlagRef[] {
  const refs: FlagRef[] = [];
  const starts = lineStarts(text);
  const lines = text.split(/\r?\n/);
  const push = (key: string, offset: number, length: number, kind: FlagRef["kind"]) => {
    const { line, column } = position(starts, offset);
    const component = enclosingComponent(lines, line - 1);
    refs.push({ key, file, line, column, endColumn: column + length, snippet: (lines[line - 1] ?? "").trim(), kind, ...(component ? { component } : {}) });
  };

  for (const m of text.matchAll(callPattern(opts.functions))) {
    const key = m[3]!;
    const keyOffset = m.index! + m[0].length - key.length - 1;
    push(key, keyOffset, key.length, "call");
  }

  for (const m of text.matchAll(ARRAY_CALL)) {
    const bodyOffset = m.index! + m[0].indexOf("[") + 1;
    for (const s of m[1]!.matchAll(STRING_LITERAL)) push(s[2]!, bodyOffset + s.index! + 1, s[2]!.length, "call");
  }

  if (opts.knownKeys) {
    const byConst = new Map<string, string>();
    for (const k of opts.knownKeys) byConst.set(toConstName(k), k);
    for (const m of text.matchAll(aliasPattern(opts.constName ?? "FLAGS"))) {
      const key = byConst.get(m[1]!);
      if (!key) continue;
      const memberOffset = m.index! + m[0].length - m[1]!.length;
      push(key, memberOffset, m[1]!.length, "alias");
    }
  }

  if (opts.members?.size) {
    const seen = new Set(refs.map((r) => `${r.line}:${r.column}`));
    for (const m of text.matchAll(MEMBER_ACCESS)) {
      const key = opts.members.get(`${m[1]}.${m[2]}`);
      if (!key) continue;
      const offset = m.index! + m[0].length - m[2]!.length;
      const at = position(starts, offset);
      if (!seen.has(`${at.line}:${at.column}`)) push(key, offset, m[2]!.length, "alias");
    }
  }

  return refs.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** `Name.MEMBER` -> key for every definition in the project (for scanning unsaved editor text). */
export async function scanFlagMembers(root: string, config: DevkitConfig, knownKeys: Iterable<string>): Promise<Map<string, string>> {
  const files = await fg(config.scan.include, { cwd: root, ignore: [...config.scan.exclude, GENERATED_TESTS], dot: false });
  const known = new Set(knownKeys);
  const found = await Promise.all(files.map(async (file) => [...parseFlagMembers(await readFile(`${root}/${file}`, "utf8"), known)]));
  return new Map(found.flat());
}

/** Scan every matching file under `root`. */
export async function scanWorkspace(root: string, config: DevkitConfig, knownKeys?: Iterable<string>): Promise<FlagRef[]> {
  const files = await fg(config.scan.include, { cwd: root, ignore: [...config.scan.exclude, GENERATED_TESTS], dot: false });
  const known = knownKeys === undefined ? undefined : new Set(knownKeys);
  const texts = await Promise.all(files.map(async (file) => ({ file, text: await readFile(`${root}/${file}`, "utf8") })));
  const opts: ScanOptions = {
    functions: config.scan.functions,
    constName: config.codegen.constName,
    knownKeys: known,
    members: new Map(texts.flatMap(({ text }) => [...parseFlagMembers(text, known ?? new Set())])),
  };
  const results = texts.map(({ file, text }) => scanText(text, file, opts));
  return results.flat();
}

/** Group references by flag key. */
export function groupByKey(refs: FlagRef[]): Map<string, FlagRef[]> {
  const map = new Map<string, FlagRef[]>();
  for (const r of refs) {
    const list = map.get(r.key);
    if (list) list.push(r);
    else map.set(r.key, [r]);
  }
  return map;
}
