/** Raw shapes returned by the Flagsmith Admin API (only the fields DevKit uses). */
export interface ApiPage<T> {
  count?: number;
  next?: string | null;
  results: T[];
}

export interface ApiFeature {
  id: number;
  name: string;
  type: string;
  description: string | null;
  created_date: string;
  initial_value: string | null;
  default_enabled: boolean;
  is_archived: boolean;
  tags: number[];
  owners: { email: string; first_name?: string; last_name?: string }[];
}

export interface ApiEnvironment {
  id: number;
  name: string;
  api_key: string;
  project: number;
  use_identity_composite_key_for_hashing?: boolean;
}

export interface ApiSegment {
  id: number;
  name: string;
  rules: ApiSegmentRule[];
}

export interface ApiSegmentRule {
  type: "ALL" | "ANY" | "NONE";
  rules?: ApiSegmentRule[];
  conditions?: { operator: string; property: string | null; value: string | null }[];
}

export interface ApiFeatureSegment {
  id: number;
  segment: number;
  priority: number;
  segment_name?: string;
}

export interface ApiAuditLog {
  created_date: string;
  log: string;
  related_object_type?: string | null;
  author?: { email?: string } | null;
  master_api_key?: { name?: string } | string | null;
  environment?: { name?: string } | number | null;
}

export interface ApiFeatureState {
  id: number;
  feature: number;
  environment: number;
  enabled: boolean;
  feature_state_value: string | number | boolean | null;
  identity: number | null;
  feature_segment: number | null;
  updated_at?: string;
}

/** Normalised model DevKit works with everywhere. */
export interface Environment {
  id: number;
  name: string;
  apiKey: string;
  /** Percentage splits hash `<apiKey>_<identifier>` (true) or the identity's database id. */
  compositeHashKey?: boolean;
}

export interface EnvFlagState {
  featureStateId: number;
  enabled: boolean;
  value: string | number | boolean | null;
  updatedAt: string | null;
  segmentOverrides: number;
  /**
   * Share of users who get the flag on, 0-100. Base state plus percentage-split segment
   * overrides; null when trait-based segments make it impossible to say.
   */
  rolloutPercent: number | null;
  /** Names of segment overrides in this environment, in priority order. */
  segments: string[];
}

export interface FlagChange {
  /** Email of the user or name of the API key, when the audit log exposes it. */
  by: string | null;
  at: string;
  environment: string | null;
}

export interface Flag {
  id: number;
  name: string;
  description: string;
  createdDate: string;
  owners: string[];
  archived: boolean;
  /** Keyed by environment name. */
  states: Record<string, EnvFlagState>;
  /**
   * Most recent change from the audit log. Self-hosted open-source Flagsmith runs on the free plan,
   * which shows 0 days of audit log, so this is usually undefined there.
   */
  lastChange?: FlagChange;
}

export interface FlagSnapshot {
  fetchedAt: string;
  projectId: number;
  environments: Environment[];
  flags: Flag[];
}
