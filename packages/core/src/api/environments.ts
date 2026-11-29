import { FlagsmithApiError, type FlagsmithClient } from "./client.js";
import type { ApiEnvironment, ApiFeatureState, Environment } from "./types.js";

export async function listEnvironments(client: FlagsmithClient, projectId: number): Promise<Environment[]> {
  let envs: ApiEnvironment[];
  try {
    envs = await client.list<ApiEnvironment>(`/environments/?project=${projectId}`);
  } catch (err) {
    throw await explainProjectError(client, projectId, err);
  }
  return envs.map((e) => ({
    id: e.id,
    name: e.name,
    apiKey: e.api_key,
    compositeHashKey: e.use_identity_composite_key_for_hashing,
  }));
}

/** Replace the API's "invalid project parameter" with the projects the key can actually see. */
async function explainProjectError(client: FlagsmithClient, projectId: number, err: unknown): Promise<unknown> {
  const projects = await client.list<{ id: number; name: string }>("/projects/").catch(() => undefined);
  if (!projects || projects.some((p) => p.id === projectId)) return err;
  const available = projects.map((p) => `${p.id} "${p.name}"`).join(", ") || "none";
  return new FlagsmithApiError(
    `Project ${projectId} was not found with this key. Available projects: ${available}. Run \`devkit init\` to pick one, or edit projectId in .flagsmith-devkit.json.`,
    400,
  );
}

/**
 * Feature states in one environment: base states and segment overrides.
 * (`/environments/{key}/featurestates/` omits segment overrides, so use the features endpoint.)
 */
export async function listFeatureStates(client: FlagsmithClient, envId: number): Promise<ApiFeatureState[]> {
  const states = await client.list<ApiFeatureState>(`/features/featurestates/?environment=${envId}&page_size=100`);
  return states.map((s) => ({
    ...s,
    identity: s.identity ?? null,
    feature_segment: s.feature_segment ?? null,
    feature_state_value: plainValue(s.feature_state_value),
  }));
}

/** This endpoint returns values as {type, string_value, integer_value, boolean_value}; flatten them. */
function plainValue(v: unknown): string | number | boolean | null {
  if (v === null || typeof v !== "object") return (v as string | number | boolean | null) ?? null;
  const o = v as { string_value?: string | null; integer_value?: number | null; boolean_value?: boolean | null };
  return o.string_value ?? o.integer_value ?? o.boolean_value ?? null;
}
