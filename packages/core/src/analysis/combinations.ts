import type { FlagSnapshot } from "../api/types.js";
import type { ExperimentsFile } from "../config/schema.js";
import type { Collision } from "./collisions.js";

export interface ComboRow {
  /** Flags that are on in this combination (empty = all off). */
  on: string[];
  /** env -> share of users (0-100) who see this combination; null if a rollout is trait-targeted. */
  percent: Record<string, number | null>;
}

export interface ComboPreview {
  experiments: string[];
  flags: string[];
  environments: string[];
  rows: ComboRow[];
  /** Notes about assumptions (layers, identity overrides, unknown rollouts). */
  notes: string[];
}

export const MAX_FLAGS = 6;

export interface ComboConstraints {
  /** child -> parents it requires (flags.deps.yaml). */
  dependencies?: Record<string, string[]>;
  /** Mutually exclusive groups: each inner array is one experiment's flags; at most one experiment per layer is on. */
  exclusive?: string[][][];
}

export interface Combo {
  /** flag -> on/off */
  values: Record<string, boolean>;
  /** Set when users can never be in this combination, with the reason. */
  impossible?: string;
}

/**
 * Every on/off combination of `flags` (capped at MAX_FLAGS → 64 combos), all-on first.
 * Combinations ruled out by dependencies or layers are kept but marked `impossible`.
 */
export function enumerateCombos(flags: string[], constraints: ComboConstraints = {}): Combo[] {
  const list = [...new Set(flags)].slice(0, MAX_FLAGS);
  const combos: Combo[] = [];
  for (let mask = (1 << list.length) - 1; mask >= 0; mask--) {
    const values: Record<string, boolean> = {};
    list.forEach((f, i) => (values[f] = (mask & (1 << (list.length - 1 - i))) !== 0));
    let impossible: string | undefined;
    for (const [child, parents] of Object.entries(constraints.dependencies ?? {})) {
      if (!values[child]) continue;
      const off = parents.find((p) => p in values && !values[p]);
      if (off) {
        impossible = `${child} requires ${off} (flags.deps.yaml)`;
        break;
      }
    }
    if (!impossible) {
      for (const layer of constraints.exclusive ?? []) {
        const active = layer.filter((expFlags) => expFlags.some((f) => values[f]));
        if (active.length > 1) {
          impossible = "experiments in the same layer never run together";
          break;
        }
      }
    }
    combos.push(impossible ? { values, impossible } : { values });
  }
  return combos;
}

type Dist = Map<string, number>; // key: sorted on-flags joined by "," -> probability

function independent(flags: string[], p: (flag: string) => number): Dist {
  let dist: Dist = new Map([["", 1]]);
  for (const f of flags) {
    const next: Dist = new Map();
    for (const [k, prob] of dist) {
      const on = [k, f].filter(Boolean).join(",");
      next.set(on, (next.get(on) ?? 0) + prob * p(f));
      next.set(k, (next.get(k) ?? 0) + prob * (1 - p(f)));
    }
    dist = next;
  }
  return dist;
}

function product(a: Dist, b: Dist): Dist {
  const out: Dist = new Map();
  for (const [ka, pa] of a) {
    for (const [kb, pb] of b) {
      const k = [ka, kb].filter(Boolean).join(",");
      out.set(k, (out.get(k) ?? 0) + pa * pb);
    }
  }
  return out;
}

/**
 * Feature 14c: which combinations of a group of overlapping experiments' flags real users see,
 * per environment. Rollouts in different experiments are treated as independent (Flagsmith hashes
 * each segment separately). Experiments sharing a layer split users evenly and never overlap.
 */
export function previewCombinations(
  snapshot: FlagSnapshot,
  file: ExperimentsFile,
  group: string[],
  environments: string[],
): ComboPreview {
  const experiments = file.experiments.filter((e) => group.includes(e.name));
  const flags = [...new Set(experiments.flatMap((e) => e.flags))].slice(0, MAX_FLAGS);
  const notes: string[] = [];
  if (experiments.flatMap((e) => e.flags).length > MAX_FLAGS) notes.push(`Only the first ${MAX_FLAGS} flags are shown.`);

  // Units: each layer is one unit (users split evenly between its experiments); other experiments are their own unit.
  const units = new Map<string, typeof experiments>();
  for (const e of experiments) {
    const id = e.layer ? `layer:${e.layer}` : `exp:${e.name}`;
    units.set(id, [...(units.get(id) ?? []), e]);
  }
  for (const [id, members] of units) {
    if (id.startsWith("layer:") && members.length > 1) {
      notes.push(`${members.map((m) => m.name).join(" and ")} share ${id.replace(":", " ")}: each user is in exactly one of them. Identity overrides bypass layers.`);
    }
  }

  const percent: Record<string, Map<string, number | null>> = {};
  for (const env of environments) {
    let unknown = false;
    const p = (flag: string) => {
      const s = snapshot.flags.find((f) => f.name === flag)?.states[env];
      if (!s) return 0;
      if (s.rolloutPercent === null) {
        unknown = true;
        return s.enabled ? 1 : 0;
      }
      return s.rolloutPercent / 100;
    };
    let dist: Dist = new Map([["", 1]]);
    for (const members of units.values()) {
      const unitFlags = (e: (typeof experiments)[number]) => e.flags.filter((f) => flags.includes(f));
      let unitDist: Dist;
      if (members.length === 1) {
        unitDist = independent(unitFlags(members[0]!), p);
      } else {
        unitDist = new Map();
        for (const m of members) {
          for (const [k, prob] of independent(unitFlags(m), p)) unitDist.set(k, (unitDist.get(k) ?? 0) + prob / members.length);
        }
      }
      dist = product(dist, unitDist);
    }
    percent[env] = new Map([...dist].map(([k, prob]) => [k, unknown ? null : Math.round(prob * 1000) / 10]));
    if (unknown) notes.push(`${env}: some rollouts are trait-targeted, so shares are unknown.`);
  }

  const keys = new Set(Object.values(percent).flatMap((m) => [...m].filter(([, v]) => v === null || v > 0).map(([k]) => k)));
  const order = (k: string) => (k ? k.split(",").length : 0);
  const rows: ComboRow[] = [...keys]
    .sort((a, b) => order(b) - order(a) || a.localeCompare(b))
    .map((k) => ({
      on: k ? k.split(",").sort() : [],
      percent: Object.fromEntries(environments.map((env) => [env, percent[env]!.get(k) ?? 0])),
    }));

  return { experiments: experiments.map((e) => e.name), flags, environments, rows, notes };
}

/** Group colliding experiments into connected sets (each set gets one combination preview). */
export function collisionGroups(collisions: Collision[]): string[][] {
  const groups: string[][] = [];
  for (const c of collisions) {
    const hits = groups.filter((g) => g.includes(c.a) || g.includes(c.b));
    const merged = [...new Set([c.a, c.b, ...hits.flat()])];
    for (const h of hits) groups.splice(groups.indexOf(h), 1);
    groups.push(merged);
  }
  return groups;
}
