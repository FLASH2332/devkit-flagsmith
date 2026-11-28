import type { FlagsmithClient } from "../api/client.js";
import { createFlag } from "../api/flags.js";
import type { ApiFeature } from "../api/types.js";
import type { ExperimentsFile } from "../config/schema.js";

export const EXPERIMENT_TAG_PREFIX = "exp:";
const TAG_COLOUR = "#6837FC";

interface ApiTag {
  id: number;
  label: string;
}

export interface SyncAction {
  kind: "create-flag" | "create-tag" | "tag-flag" | "untag-flag" | "create-segment";
  segment?: string;
  experiment?: string;
  flag?: string;
  tag?: string;
}

/**
 * Feature 1b: make Flagsmith match flags.experiments.yaml.
 *  - every flag an experiment lists exists (created off)
 *  - each running/draft experiment has an `exp:<name>` tag on exactly its flags
 * Returns the planned actions; applies them unless `dryRun`.
 */
export async function syncExperiments(
  client: FlagsmithClient,
  projectId: number,
  file: ExperimentsFile,
  opts: { dryRun?: boolean } = {},
): Promise<SyncAction[]> {
  const actions: SyncAction[] = [];
  const features = new Map(
    (await client.list<ApiFeature>(`/projects/${projectId}/features/?page_size=100`)).map((f) => [f.name, f]),
  );
  const tags = new Map((await client.list<ApiTag>(`/projects/${projectId}/tags/`)).map((t) => [t.label, t]));
  const active = file.experiments.filter((e) => e.status !== "done");

  // 1. Missing flags.
  for (const e of active) {
    for (const key of e.flags) {
      if (features.has(key) || actions.some((a) => a.kind === "create-flag" && a.flag === key)) continue;
      actions.push({ kind: "create-flag", experiment: e.name, flag: key });
      if (!opts.dryRun) {
        const created = await createFlag(client, projectId, key, `Experiment flag for ${e.name}`);
        features.set(key, created);
      }
    }
  }

  // 2. Tags: desired tag set per flag.
  const desired = new Map<string, Set<string>>();
  for (const e of active) {
    const label = `${EXPERIMENT_TAG_PREFIX}${e.name}`;
    if (!tags.has(label)) {
      actions.push({ kind: "create-tag", experiment: e.name, tag: label });
      if (!opts.dryRun) {
        tags.set(label, await client.request<ApiTag>("POST", `/projects/${projectId}/tags/`, { label, color: TAG_COLOUR, project: projectId }));
      }
    }
    for (const key of e.flags) desired.set(key, new Set([...(desired.get(key) ?? []), label]));
  }

  // 3. Layers: one trait segment per layered experiment, layer_<layer> == <experiment>.
  const layered = active.filter((e) => e.layer);
  if (layered.length) {
    const segments = new Set((await client.list<{ name: string }>(`/projects/${projectId}/segments/?page_size=100`)).map((s) => s.name));
    for (const e of layered) {
      const name = `layer_${e.layer}__${e.name}`;
      if (segments.has(name)) continue;
      actions.push({ kind: "create-segment", experiment: e.name, segment: name });
      if (!opts.dryRun) {
        await client.request("POST", `/projects/${projectId}/segments/`, {
          name,
          project: projectId,
          description: `Users assigned to experiment ${e.name} in layer ${e.layer} (trait set by layerTraits()).`,
          rules: [
            {
              type: "ALL",
              rules: [{ type: "ANY", rules: [], conditions: [{ operator: "EQUAL", property: `layer_${e.layer}`, value: e.name }] }],
              conditions: [],
            },
          ],
        });
      }
    }
  }

  const tagById = new Map([...tags.values()].map((t) => [t.id, t.label]));
  for (const f of features.values()) {
    const current = (f.tags ?? []).map((id) => tagById.get(id)).filter((l): l is string => !!l);
    const keep = current.filter((l) => !l.startsWith(EXPERIMENT_TAG_PREFIX) || desired.get(f.name)?.has(l));
    const add = [...(desired.get(f.name) ?? [])].filter((l) => !current.includes(l));
    const removed = current.filter((l) => !keep.includes(l));
    if (!add.length && !removed.length) continue;
    for (const tag of add) actions.push({ kind: "tag-flag", flag: f.name, tag });
    for (const tag of removed) actions.push({ kind: "untag-flag", flag: f.name, tag });
    if (!opts.dryRun) {
      const ids = [...keep, ...add].map((l) => tags.get(l)?.id).filter((id): id is number => id !== undefined);
      const otherIds = (f.tags ?? []).filter((id) => !tagById.get(id)?.startsWith(EXPERIMENT_TAG_PREFIX));
      await client.request("PATCH", `/projects/${projectId}/features/${f.id}/`, { tags: [...new Set([...otherIds, ...ids])] });
    }
  }
  return actions;
}
