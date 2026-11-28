import type { FlagsmithClient } from "./client.js";
import type { ApiFeatureSegment, ApiFeatureState, ApiSegment } from "./types.js";

export async function listSegments(client: FlagsmithClient, projectId: number): Promise<ApiSegment[]> {
  return client.list<ApiSegment>(`/projects/${projectId}/segments/?page_size=100`);
}

export interface SegmentOverrideInput {
  environmentId: number;
  featureId: number;
  segmentId: number;
  enabled: boolean;
  value?: string | number | boolean | null;
}

/** `/features/featurestates/` takes values as a typed object, not as a bare string or number. */
function typedValue(v: string | number | boolean | null) {
  if (typeof v === "boolean") return { type: "bool", boolean_value: v };
  if (typeof v === "number" && Number.isInteger(v)) return { type: "int", integer_value: v };
  return { type: "unicode", string_value: v === null ? null : String(v) };
}

/**
 * Create or update the override of `featureId` for `segmentId` in one environment.
 * Flagsmith models this as a feature-segment (priority holder) plus a feature state pointing at it.
 */
export async function upsertSegmentOverride(client: FlagsmithClient, input: SegmentOverrideInput): Promise<void> {
  const { environmentId, featureId, segmentId, enabled, value } = input;
  const existing = await client.list<ApiFeatureSegment>(
    `/features/feature-segments/?environment=${environmentId}&feature=${featureId}`,
  );
  let fs = existing.find((s) => s.segment === segmentId);
  if (!fs) {
    fs = await client.request<ApiFeatureSegment>("POST", `/features/feature-segments/`, {
      feature: featureId,
      segment: segmentId,
      environment: environmentId,
    });
  }
  const states = await client.list<ApiFeatureState>(
    `/features/featurestates/?environment=${environmentId}&feature=${featureId}&page_size=100`,
  );
  const state = states.find((s) => s.feature_segment === fs!.id);
  // The server's validation needs these on updates too, not just when creating.
  const body: Record<string, unknown> = { enabled, feature: featureId, environment: environmentId, feature_segment: fs.id };
  if (value !== undefined) body.feature_state_value = typedValue(value);
  if (state) await client.request("PATCH", `/features/featurestates/${state.id}/`, body);
  else await client.request("POST", `/features/featurestates/`, body);
}
