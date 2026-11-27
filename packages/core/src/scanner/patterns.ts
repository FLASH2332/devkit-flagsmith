import { DEFAULT_FUNCTIONS } from "../config/schema.js";

/** Flag keys are restricted to a safe character set. */
export const FLAG_KEY = "[A-Za-z0-9_.\\-]+";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `fn('key')`, `obj.fn("key")`, `fn(`key`)`. Group 1 = function, group 2 = quote, group 3 = key.
 */
export function callPattern(extraFunctions: string[] = []): RegExp {
  const fns = [...new Set([...DEFAULT_FUNCTIONS, ...extraFunctions])].map(escape).join("|");
  return new RegExp(`\\b(${fns})\\s*\\(\\s*(['"\`])(${FLAG_KEY})\\2`, "g");
}

/** `useFlags(['a', "b"])`: the array body is group 1. */
export const ARRAY_CALL = /\buseFlags\s*\(\s*\[([^\]]*)\]/g;
export const STRING_LITERAL = new RegExp(`(['"\`])(${FLAG_KEY})\\1`, "g");

/** `FLAGS.NEW_CHECKOUT` (generated constant) — alias for a flag key. Group 1 = const name, group 2 = member. */
export function aliasPattern(constName: string): RegExp {
  return new RegExp(`\\b${escape(constName)}\\.([A-Z0-9_]+)\\b`, "g");
}

/** Flag key -> generated constant member name, e.g. new-checkout.v2 -> NEW_CHECKOUT_V2. */
export function toConstName(key: string): string {
  const name = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return /^[0-9]/.test(name) ? `_${name}` : name;
}
