import type { FlagsmithClient } from "./client.js";
import { listEnvironments, listFeatureStates } from "./environments.js";
import type { ApiFeature, ApiFeatureState, EnvFlagState, Flag, FlagSnapshot } from "./types.js";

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
  const statesByEnv = await Promise.all(environments.map((e) => listFeatureStates(client, e.apiKey)));

  const flags: Flag[] = features.map((f) => {
    const states: Record<string, EnvFlagState> = {};
    environments.forEach((env, i) => {
      const forFeature = (statesByEnv[i] ?? []).filter((s) => s.feature === f.id && s.identity === null);
      const base = forFeature.find((s) => s.feature_segment === null);
      if (!base) return;
      states[env.name] = {
        featureStateId: base.id,
        enabled: base.enabled,
        value: base.feature_state_value,
        updatedAt: base.updated_at ?? null,
        segmentOverrides: forFeature.length - 1,
      };
    });
    return {
      id: f.id,
      name: f.name,
      description: f.description ?? "",
      createdDate: f.created_date,
      owners: f.owners.map((o) => o.email),
      archived: f.is_archived,
      states,
    };
  });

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
