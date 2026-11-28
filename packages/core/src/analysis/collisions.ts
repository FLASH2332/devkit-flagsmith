import fg from "fast-glob";
import type { ExperimentsFile } from "../config/schema.js";
import type { FlagRef } from "../scanner/scan.js";
import type { Finding } from "./types.js";

/** What an experiment touches. */
export interface Surface {
  files: string[];
  components: string[];
  routes: string[];
}

export interface Collision {
  a: string;
  b: string;
  files: string[];
  components: string[];
  routes: string[];
  /** Set when both experiments are in the same layer, so they never run on the same user. */
  layer?: string;
}

export interface CollisionReport {
  /** Running experiment names, in matrix order. */
  experiments: string[];
  /** experiment -> files it touches (kept for existing callers) */
  footprint: Record<string, string[]>;
  /** experiment -> files, components and routes */
  surfaces: Record<string, Surface>;
  /** experiment -> layer */
  layers: Record<string, string>;
  /** Overlaps between running experiments, including layered (mutually exclusive) ones. */
  collisions: Collision[];
  findings: Finding[];
}

/**
 * Route for a file under Next.js-style `app/` or `pages/` directories, e.g.
 * src/app/checkout/page.tsx -> /checkout, pages/blog/[slug].tsx -> /blog/[slug].
 */
export function routeForFile(file: string): string | undefined {
  const m = /(?:^|\/)(app|pages)\/(.*)$/.exec(file);
  if (!m) return undefined;
  const [, kind, rest] = m;
  let path = rest!.replace(/\.(tsx?|jsx?|mdx?)$/, "");
  if (kind === "app") {
    if (!/(^|\/)(page|layout|route)$/.test(path)) return undefined;
    path = path.replace(/(^|\/)(page|layout|route)$/, "");
  } else {
    path = path.replace(/(^|\/)index$/, "");
    if (path.startsWith("_") || path.startsWith("api/")) return undefined;
  }
  path = path
    .split("/")
    .filter((seg) => seg && !/^\(.*\)$/.test(seg)) // drop (route groups)
    .join("/");
  return `/${path}`;
}

const intersect = (a: string[], b: string[]) => {
  const set = new Set(b);
  return a.filter((x) => set.has(x));
};

/**
 * Feature 14. Two running experiments collide when they share a file, a component or a route.
 * Files and components come from flag checks (plus `paths` / `components`); routes come from
 * `routes` plus app/ and pages/ file conventions. Experiments in the same `layer` are mutually
 * exclusive, so their overlap is reported as info, not an error.
 */
export async function detectCollisions(root: string, exp: ExperimentsFile, refs: FlagRef[]): Promise<CollisionReport> {
  const running = exp.experiments.filter((e) => e.status === "running");
  const surfaces: Record<string, Surface> = {};
  const layers: Record<string, string> = {};

  for (const e of running) {
    const own = refs.filter((r) => e.flags.includes(r.key));
    const files = new Set(own.map((r) => r.file));
    if (e.paths.length) for (const f of await fg(e.paths, { cwd: root })) files.add(f);
    const components = new Set([...e.components, ...own.map((r) => r.component).filter((c): c is string => !!c)]);
    const routes = new Set([...e.routes, ...[...files].map(routeForFile).filter((r): r is string => !!r)]);
    surfaces[e.name] = { files: [...files].sort(), components: [...components].sort(), routes: [...routes].sort() };
    if (e.layer) layers[e.name] = e.layer;
  }

  const collisions: Collision[] = [];
  for (let i = 0; i < running.length; i++) {
    for (let j = i + 1; j < running.length; j++) {
      const a = running[i]!;
      const b = running[j]!;
      const sa = surfaces[a.name]!;
      const sb = surfaces[b.name]!;
      const c: Collision = {
        a: a.name,
        b: b.name,
        files: intersect(sa.files, sb.files),
        components: intersect(sa.components, sb.components),
        routes: intersect(sa.routes, sb.routes),
      };
      if (a.layer && a.layer === b.layer) c.layer = a.layer;
      if (c.files.length || c.components.length || c.routes.length) collisions.push(c);
    }
  }

  const describe = (c: Collision) =>
    [
      c.components.length ? `component ${c.components.join(", ")}` : "",
      c.routes.length ? `route ${c.routes.join(", ")}` : "",
      c.files.length ? c.files.join(", ") : "",
    ]
      .filter(Boolean)
      .join("; ");

  const findings: Finding[] = collisions.map((c) => {
    const flags = running.filter((e) => e.name === c.a || e.name === c.b).flatMap((e) => e.flags);
    const touched = refs.filter((r) => flags.includes(r.key) && (c.files.includes(r.file) || (r.component && c.components.includes(r.component))));
    return c.layer
      ? {
          check: "collision" as const,
          severity: "info" as const,
          message: `Experiments "${c.a}" and "${c.b}" overlap (${describe(c)}) but share layer "${c.layer}", so no user sees both.`,
          refs: touched,
        }
      : {
          check: "collision" as const,
          severity: "error" as const,
          message: `Experiments "${c.a}" and "${c.b}" both touch ${describe(c)}. Results may be confounded. Put them in the same layer to make them mutually exclusive.`,
          refs: touched,
        };
  });

  const footprint = Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [k, v.files]));
  return { experiments: running.map((e) => e.name), footprint, surfaces, layers, collisions, findings };
}
