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
}

export interface EnvFlagState {
  featureStateId: number;
  enabled: boolean;
  value: string | number | boolean | null;
  updatedAt: string | null;
  segmentOverrides: number;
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
}

export interface FlagSnapshot {
  fetchedAt: string;
  projectId: number;
  environments: Environment[];
  flags: Flag[];
}
