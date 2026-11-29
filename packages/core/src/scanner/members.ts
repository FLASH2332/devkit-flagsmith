/**
 * Constants that name flags: TypeScript/JavaScript `enum X {}` and `const X = {}` objects, and
 * Python `Enum` classes. `X.MEMBER` then counts as a reference to the member's string value,
 * even when the member name differs from the key.
 */
const TS_BLOCK = /\b(?:enum\s+([A-Za-z_]\w*)\s*\{|const\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(?:Object\.freeze\(\s*)?\{)([^{}]*)\}/g;
const TS_MEMBER = /(?<=^|[,\n{])[ \t]*([A-Za-z_]\w*)\s*[:=]\s*(['"])([A-Za-z0-9_.\-]+)\2/g;
const PY_CLASS = /^class\s+([A-Za-z_]\w*)\s*\([^)]*Enum[^)]*\)\s*:[^\n]*\n((?:(?:[ \t]+[^\n]*|[ \t]*\r?)(?:\n|$))+)/gm;
const PY_MEMBER = /^[ \t]+([A-Za-z_]\w*)\s*=\s*(['"])([A-Za-z0-9_.\-]+)\2/gm;
/** A constant with such a name holds flag keys even before the flags exist in Flagsmith. */
const FLAG_NAME = /^(?:feature|flag)s?(?:_?(?:flags?|keys?|names?|toggles?))?$/i;

/** `Name.MEMBER` -> flag key, for the definitions in one file. */
export function parseFlagMembers(text: string, knownKeys: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  const add = (name: string, body: string, pattern: RegExp) => {
    for (const m of body.matchAll(pattern)) {
      const member = m[1]!;
      const value = m[3]!;
      if (knownKeys.has(value) || FLAG_NAME.test(name)) out.set(`${name}.${member}`, value);
    }
  };
  const code = text.replace(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/[^\n]*/gm, "");
  for (const m of code.matchAll(TS_BLOCK)) add(m[1] ?? m[2]!, m[3]!, TS_MEMBER);
  for (const m of text.matchAll(PY_CLASS)) add(m[1]!, m[2]!, PY_MEMBER);
  return out;
}

export const MEMBER_ACCESS = /(?<![\w.])([A-Za-z_]\w*)\.([A-Za-z_]\w*)\b/g;
