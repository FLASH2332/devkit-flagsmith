import type { FlagsmithClient } from "./client.js";
import type { ApiFeatureState } from "./types.js";

export interface IdentityRef {
  id: number;
  identifier: string;
}

/** Find an identity by its exact identifier in one environment (admin API search). */
export async function findIdentity(client: FlagsmithClient, envKey: string, identifier: string): Promise<IdentityRef | undefined> {
  const found = await client.list<IdentityRef>(
    `/environments/${envKey}/identities/?q=${encodeURIComponent(identifier)}&page_size=100`,
  );
  return found.find((i) => i.identifier === identifier);
}

/** Traits of an identity as a plain record. */
export async function identityTraits(
  client: FlagsmithClient,
  envKey: string,
  identityId: number,
): Promise<Record<string, string | number | boolean>> {
  const traits = await client.list<{ trait_key: string; trait_value: string | number | boolean }>(
    `/environments/${envKey}/identities/${identityId}/traits/`,
  );
  return Object.fromEntries(traits.map((t) => [t.trait_key, t.trait_value]));
}

/** Identity overrides (feature states set for this identity only). */
export async function identityOverrides(client: FlagsmithClient, envKey: string, identityId: number): Promise<ApiFeatureState[]> {
  return client.list<ApiFeatureState>(`/environments/${envKey}/identities/${identityId}/featurestates/`);
}
