// Public API of @flagsmith-devkit/core. Import from here only.
export * from "./api/types.js";
export { FlagsmithApiError, FlagsmithClient, type ClientOptions } from "./api/client.js";
export { listEnvironments, listFeatureStates } from "./api/environments.js";
export { createFlag, deleteFlag, fetchSnapshot, listFeatures, setFlagEnabled } from "./api/flags.js";

export * from "./config/schema.js";
export { ConfigError, dashboardFlagUrl, findUp, loadDotEnv, loadWorkspace, type Workspace } from "./config/load.js";

export { callPattern, toConstName } from "./scanner/patterns.js";
export { groupByKey, scanText, scanWorkspace, type FlagRef, type ScanOptions } from "./scanner/scan.js";

export { CACHE_FILE, getSnapshot, type SnapshotOptions } from "./cache/cache.js";

export { createClient } from "./workspace.js";

export { ageInDays, type CheckId, type Finding, type Severity } from "./analysis/types.js";
export { findStale, type StaleOptions } from "./analysis/stale.js";
export { diffEnvironments, envDiffFindings, type EnvDiffRow } from "./analysis/env-diff.js";
export { checkDependencies, dependencyMap, type DepViolation } from "./analysis/deps.js";
export { computeHealth, type FlagHealth, type HealthVerdict } from "./analysis/health.js";
export { detectCollisions, type Collision, type CollisionReport } from "./analysis/collisions.js";
