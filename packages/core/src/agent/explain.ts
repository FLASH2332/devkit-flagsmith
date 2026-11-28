import { createHash } from "node:crypto";
import type { FlagsmithClient } from "../api/client.js";
import { listFeatureStates } from "../api/environments.js";
import { findIdentity, identityOverrides, identityTraits } from "../api/identities.js";
import { listSegments } from "../api/segments.js";
import type { ApiFeatureSegment, ApiSegment, ApiSegmentRule, FlagSnapshot } from "../api/types.js";
import type { Workspace } from "../config/load.js";

export interface FlagExplanation {
  flag: string;
  environment: string;
  identifier: string;
  identityFound: boolean;
  enabled: boolean;
  value: unknown;
  decidedBy: "identity_override" | "segment" | "environment_default";
  segment?: string;
  /** Evaluation trace in order, one plain sentence per step. */
  steps: string[];
  /** What would flip the result (e.g. "remove the identity override", "set trait plan=pro"). */
  whatWouldChange: string[];
}

export interface ExplainOptions {
  flag: string;
  environment: string;
  identifier: string;
  /** Extra or overriding traits to evaluate with (what-if). */
  traits?: Record<string, unknown>;
}

const onOff = (b: boolean) => (b ? "on" : "off");

/** The admin API sometimes returns values as {type, string_value, ...}; flatten them. */
function plain(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v ?? null;
  const o = v as { string_value?: unknown; integer_value?: unknown; boolean_value?: unknown };
  return o.string_value ?? o.integer_value ?? o.boolean_value ?? null;
}

/** Feature 5: why does this identity get this flag value? (identity override → segment overrides by priority → env default) */
export async function explainFlagForIdentity(
  client: FlagsmithClient,
  snapshot: FlagSnapshot,
  ws: Workspace,
  opts: ExplainOptions,
): Promise<FlagExplanation> {
  void ws;
  const flag = snapshot.flags.find((f) => f.name === opts.flag);
  if (!flag) throw new Error(`Unknown flag "${opts.flag}".`);
  const env = snapshot.environments.find((e) => e.name === opts.environment);
  if (!env) throw new Error(`Unknown environment "${opts.environment}".`);
  const base = flag.states[env.name];
  const steps: string[] = [];
  const whatWouldChange: string[] = [];
  const result = (r: Pick<FlagExplanation, "enabled" | "value" | "decidedBy" | "segment">, identityFound: boolean): FlagExplanation => ({
    flag: flag.name, environment: env.name, identifier: opts.identifier, identityFound, ...r, steps, whatWouldChange,
  });

  const identity = await findIdentity(client, env.apiKey, opts.identifier);
  let traits: Record<string, unknown> = { ...(opts.traits ?? {}) };
  if (identity) {
    traits = { ...(await identityTraits(client, env.apiKey, identity.id)), ...traits };
    steps.push(`Identity "${opts.identifier}" exists in ${env.name} with ${Object.keys(traits).length} trait(s).`);
    const override = (await identityOverrides(client, env.apiKey, identity.id)).find((s) => s.feature === flag.id);
    if (override) {
      steps.push(`Identity override found: ${onOff(override.enabled)}. Identity overrides beat segments and the environment default.`);
      whatWouldChange.push(`Remove the identity override for "${opts.identifier}" to fall back to segments and the environment default.`);
      return result({ enabled: override.enabled, value: plain(override.feature_state_value), decidedBy: "identity_override" }, true);
    }
    steps.push("No identity override for this flag.");
  } else {
    steps.push(`Identity "${opts.identifier}" does not exist in ${env.name}; evaluating with ${Object.keys(traits).length ? "the supplied traits" : "no traits"}.`);
  }

  // Segment overrides, lowest priority number first.
  const [states, featureSegments, segments] = await Promise.all([
    listFeatureStates(client, env.id),
    client.list<ApiFeatureSegment>(`/features/feature-segments/?environment=${env.id}&feature=${flag.id}`),
    listSegments(client, snapshot.projectId),
  ]);
  // The key Flagsmith buckets percentage splits by (per-environment setting).
  const hashKey = env.compositeHashKey === false ? String(identity?.id ?? opts.identifier) : `${env.apiKey}_${opts.identifier}`;
  const overrides = states
    .filter((s) => s.feature === flag.id && s.identity === null && s.feature_segment !== null)
    .map((state) => ({ state, fs: featureSegments.find((x) => x.id === state.feature_segment) }))
    .sort((a, b) => (a.fs?.priority ?? 0) - (b.fs?.priority ?? 0));
  const unmatched: string[] = [];
  for (const { state, fs } of overrides) {
    const segment: ApiSegment | undefined = segments.find((s) => s.id === fs?.segment);
    if (!segment) continue;
    if (evaluateSegment(segment, traits, hashKey)) {
      const pctNote = hasPercentage(segment) ? " (percentage bucket, approximate)" : "";
      steps.push(`Segment "${segment.name}" (priority ${fs?.priority ?? "?"}) matches${pctNote}, so its override applies: ${onOff(state.enabled)}.`);
      whatWouldChange.push(`Change traits so "${segment.name}" no longer matches, or edit that segment override.`);
      return result({ enabled: state.enabled, value: plain(state.feature_state_value), decidedBy: "segment", segment: segment.name }, !!identity);
    }
    steps.push(`Segment "${segment.name}" (priority ${fs?.priority ?? "?"}) does not match.`);
    unmatched.push(segment.name);
  }
  if (!overrides.length) steps.push("This flag has no segment overrides in this environment.");

  const enabled = base?.enabled ?? false;
  steps.push(`Falling back to the environment default in ${env.name}: ${onOff(enabled)}.`);
  for (const name of unmatched) whatWouldChange.push(`Set traits so segment "${name}" matches to get its override instead.`);
  whatWouldChange.push(`Add an identity override for "${opts.identifier}", or change the ${env.name} default.`);
  return result({ enabled, value: base?.value ?? null, decidedBy: "environment_default" }, !!identity);
}

function hasPercentage(segment: ApiSegment): boolean {
  const walk = (r: ApiSegmentRule): boolean =>
    (r.conditions ?? []).some((c) => c.operator === "PERCENTAGE_SPLIT") || (r.rules ?? []).some(walk);
  return segment.rules.some(walk);
}

/** Does `traits` match `segment`? `hashKey` is the identity key used for PERCENTAGE_SPLIT / MODULO bucketing. */
export function evaluateSegment(segment: ApiSegment, traits: Record<string, unknown>, hashKey: string): boolean {
  if (!segment.rules.length) return false;
  return segment.rules.every((r) => matchRule(r, traits, segment.id, hashKey));
}

function matchRule(rule: ApiSegmentRule, traits: Record<string, unknown>, segmentId: number, hashKey: string): boolean {
  const results = [
    ...(rule.conditions ?? []).map((c) => matchCondition(c, traits, segmentId, hashKey)),
    ...(rule.rules ?? []).map((r) => matchRule(r, traits, segmentId, hashKey)),
  ];
  if (rule.type === "ANY") return results.some(Boolean);
  if (rule.type === "NONE") return !results.some(Boolean);
  return results.every(Boolean);
}

/** Percentage bucket 0-100 as Flagsmith's engine computes it: md5 of the ids joined by ",". */
export function hashedPercentage(ids: (string | number)[]): number {
  const hex = createHash("md5").update(ids.join(",")).digest("hex");
  return (Number(BigInt(`0x${hex}`) % 9999n) / 9998) * 100;
}

function matchCondition(
  c: { operator: string; property: string | null; value: string | null },
  traits: Record<string, unknown>,
  segmentId: number,
  hashKey: string,
): boolean {
  const raw = c.property ? traits[c.property] : undefined;
  const has = raw !== undefined && raw !== null;
  const expected = c.value ?? "";
  switch (c.operator) {
    case "IS_SET": return has;
    case "IS_NOT_SET": return !has;
    case "PERCENTAGE_SPLIT": {
      const key = has ? String(raw) : hashKey;
      return hashedPercentage([segmentId, key]) <= Number(expected);
    }
  }
  if (!has) return false;
  const actual = String(raw);
  const a = Number(actual);
  const e = Number(expected);
  const numeric = actual.trim() !== "" && expected.trim() !== "" && !Number.isNaN(a) && !Number.isNaN(e);
  switch (c.operator) {
    case "EQUAL": return numeric ? a === e : actual.toLowerCase() === expected.toLowerCase();
    case "NOT_EQUAL": return numeric ? a !== e : actual.toLowerCase() !== expected.toLowerCase();
    case "GREATER_THAN": return numeric && a > e;
    case "GREATER_THAN_INCLUSIVE": return numeric && a >= e;
    case "LESS_THAN": return numeric && a < e;
    case "LESS_THAN_INCLUSIVE": return numeric && a <= e;
    case "CONTAINS": return actual.includes(expected);
    case "NOT_CONTAINS": return !actual.includes(expected);
    case "REGEX":
      try { return new RegExp(expected).test(actual); } catch { return false; }
    case "IN": return expected.split(",").map((s) => s.trim()).includes(actual);
    case "MODULO": {
      const [div, rem] = expected.split("|").map(Number);
      return !!div && !Number.isNaN(a) && a % div === rem;
    }
    default: return false;
  }
}
