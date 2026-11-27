import type { FlagsmithClient } from "./client.js";
import type { ApiEnvironment, ApiFeatureState, Environment } from "./types.js";

export async function listEnvironments(client: FlagsmithClient, projectId: number): Promise<Environment[]> {
  const envs = await client.list<ApiEnvironment>(`/environments/?project=${projectId}`);
  return envs.map((e) => ({ id: e.id, name: e.name, apiKey: e.api_key }));
}

/** All feature states in one environment (base, segment and identity overrides). */
export async function listFeatureStates(client: FlagsmithClient, envKey: string): Promise<ApiFeatureState[]> {
  return client.list<ApiFeatureState>(`/environments/${envKey}/featurestates/?page_size=100`);
}
