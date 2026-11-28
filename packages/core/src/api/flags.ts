import type { FlagsmithClient } from "./client.js";
import { listEnvironments, listFeatureStates } from "./environments.js";
import { fetchLastChanges } from "./audit.js";
import { computeRollout, segmentPercent } from "./rollout.js";
import type { ApiFeature, ApiFeatureSegment, ApiFeatureState, ApiSegment, EnvFlagState, Flag, FlagSnapshot } from "./types.js";

export async function listFeatures(client: FlagsmithClient, projectId: number): Promise<ApiFeature[]> {
  return client.list<ApiFeature>(`/projects/${projectId}/features/?page_size=100`);
}

/** Fetch every flag with its state in every environment. */
export async function fetchSnapshot(
  client: FlagsmithClient,
  projectId: number,
  envFilter?: string[],
): Promise<FlagSnapshot> {
  const [allEnvs, features] = await Promise.all([listEnvironments(client, projectId), listFeatures(client, projectId)]);
  const environments = envFilter?.length ? allEnvs.filter((e) => envFilter.includes(e.name)) : allEnvs;
  const [statesByEnv, changes] = await Promise.all([
    Promise.all(environments.map((e) => listFeatureStates(client, e.id))),
    fetchLastChanges(client, projectId),
  ]);

  // Segment rules are only needed when some flag has segment overrides.
  const hasOverrides = statesByEnv.some((list) => list.some((s) => s.feature_segment !== null && s.identity === null));
  const segments = hasOverrides
    ? new Map((await client.list<ApiSegment>(`/projects/${projectId}/segments/?page_size=100`)).map((s) => [s.id, s]))
    : new Map<number, ApiSegment>();

  const flags: Flag[] = await Promise.all(
    features.map(async (f) => {
      const states: Record<string, EnvFlagState> = {};
      await Promise.all(
        environments.map(async (env, i) => {
          const forFeature = (statesByEnv[i] ?? []).filter((s) => s.feature === f.id && s.identity === null);
          const base = forFeature.find((s) => s.feature_segment === null);
          if (!base) return;
          const overrides = forFeature.filter((s) => s.feature_segment !== null);
          const featureSegments = overrides.length
            ? await client.list<ApiFeatureSegment>(`/features/feature-segments/?environment=${env.id}&feature=${f.id}`)
            : [];
          const bySegmentId = new Map(featureSegments.map((fs) => [fs.id, fs]));
          const ordered = overrides
            .map((s) => ({ state: s, fs: bySegmentId.get(s.feature_segment!) }))
            .sort((a, b) => (a.fs?.priority ?? 0) - (b.fs?.priority ?? 0));
          states[env.name] = {
            featureStateId: base.id,
            enabled: base.enabled,
            value: base.feature_state_value,
            updatedAt: [base, ...overrides].map((s) => s.updated_at ?? "").sort().at(-1) || null,
            segmentOverrides: overrides.length,
            rolloutPercent: computeRollout(
              base.enabled,
              ordered.map(({ state, fs }) => ({ enabled: state.enabled, percent: segmentPercent(fs && segments.get(fs.segment)) })),
            ),
            segments: ordered.map(({ fs }) => fs?.segment_name ?? segments.get(fs?.segment ?? -1)?.name ?? "segment"),
          };
        }),
      );
      return {
        id: f.id,
        name: f.name,
        description: f.description ?? "",
        createdDate: f.created_date,
        owners: f.owners.map((o) => o.email),
        archived: f.is_archived,
        states,
        lastChange: changes.get(f.name),
      };
    }),
  );

  return { fetchedAt: new Date().toISOString(), projectId, environments, flags };
}

/** Create a flag (off in every environment). */
export async function createFlag(
  client: FlagsmithClient,
  projectId: number,
  name: string,
  description = "Created by Flagsmith DevKit",
): Promise<ApiFeature> {
  return client.request<ApiFeature>("POST", `/projects/${projectId}/features/`, {
    name,
    description,
    default_enabled: false,
  });
}

export async function setFlagEnabled(
  client: FlagsmithClient,
  envKey: string,
  featureStateId: number,
  enabled: boolean,
): Promise<ApiFeatureState> {
  return client.request<ApiFeatureState>("PATCH", `/environments/${envKey}/featurestates/${featureStateId}/`, { enabled });
}

export async function deleteFlag(client: FlagsmithClient, projectId: number, featureId: number): Promise<void> {
  await client.request("DELETE", `/projects/${projectId}/features/${featureId}/`);
}

/** Set a flag's value (remote config) in one environment. */
export async function setFlagValue(
  client: FlagsmithClient,
  envKey: string,
  featureStateId: number,
  value: string | number | boolean | null,
): Promise<ApiFeatureState> {
  return client.request<ApiFeatureState>("PATCH", `/environments/${envKey}/featurestates/${featureStateId}/`, {
    feature_state_value: value,
  });
}

/** Update flag metadata (description). */
export async function updateFlag(
  client: FlagsmithClient,
  projectId: number,
  featureId: number,
  patch: { description?: string },
): Promise<ApiFeature> {
  return client.request<ApiFeature>("PATCH", `/projects/${projectId}/features/${featureId}/`, patch);
}
