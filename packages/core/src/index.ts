// Public API of @flagsmith-devkit/core. Import from here only.
export * from "./api/types.js";
export { FlagsmithApiError, FlagsmithClient, type ClientOptions } from "./api/client.js";
export { listEnvironments, listFeatureStates } from "./api/environments.js";
export { fetchLastChanges } from "./api/audit.js";
export { computeRollout, segmentPercent } from "./api/rollout.js";
export { createFlag, deleteFlag, fetchSnapshot, listFeatures, setFlagEnabled } from "./api/flags.js";

export * from "./config/schema.js";
export { ConfigError, dashboardFlagUrl, findUp, loadDotEnv, loadWorkspace, parseExperiments, type Workspace } from "./config/load.js";

export { callPattern, toConstName } from "./scanner/patterns.js";
export { enclosingComponent, groupByKey, scanText, scanWorkspace, type FlagRef, type ScanOptions } from "./scanner/scan.js";
export {
  mergeAnnotations,
  parseAnnotations,
  scanAnnotations,
  type FlagAnnotation,
  type FlagMeta,
} from "./scanner/annotations.js";

export { CACHE_FILE, getSnapshot, type SnapshotOptions } from "./cache/cache.js";

export { createClient } from "./workspace.js";

export { ageInDays, type CheckId, type Finding, type Severity } from "./analysis/types.js";
export { findStale, type StaleOptions } from "./analysis/stale.js";
export { diffEnvironments, envDiffFindings, rolloutSuffix, type EnvDiffRow } from "./analysis/env-diff.js";
export { checkDependencies, dependencyMap, type DepViolation } from "./analysis/deps.js";
export { computeHealth, type FlagHealth, type HealthVerdict } from "./analysis/health.js";
export { detectCollisions, routeForFile, type Collision, type CollisionReport, type Surface } from "./analysis/collisions.js";
export {
  collisionGroups,
  enumerateCombos,
  MAX_FLAGS,
  previewCombinations,
  type Combo,
  type ComboConstraints,
  type ComboPreview,
  type ComboRow,
} from "./analysis/combinations.js";

export { buildCodegenInput, type CodegenInput } from "./codegen/shared.js";
export { generateTypeScript } from "./codegen/typescript.js";
export { generatePython } from "./codegen/python.js";

export {
  ensureGitignored,
  localOverridesPath,
  parseOverrideValue,
  readLocalOverrides,
  setLocalOverride,
  unsetLocalOverride,
  writeLocalOverrides,
} from "./local/overrides.js";

export { runChecks, type CheckOptions, type CheckReport } from "./checks.js";

export { editDistance, suggestKeys } from "./analysis/suggest.js";
export { runCodegen, type CodegenResult, type CodegenSummary } from "./codegen/write.js";
export { checkExpiry, type ExpiryOptions } from "./analysis/expiry.js";
export { guardRunningExperiments, type GuardInput } from "./analysis/experiment-guard.js";
export { EXPERIMENT_TAG_PREFIX, syncExperiments, type SyncAction } from "./experiments/sync.js";
export { gitChangedFiles, gitFileAtBase, gitRoot } from "./git/git.js";
export {
  generateTestFile,
  planFlagTests,
  testTargets,
  writeFlagTests,
  type FlagTestPlan,
  type TestFramework,
  type TestgenResult,
  type TestTarget,
} from "./codegen/tests.js";
export {
  evaluateThreshold,
  readMetric,
  validateRule,
  type ThresholdDecision,
  type ThresholdRule,
} from "./analysis/threshold.js";
export { addExperiment, ExperimentError, normaliseExperiment, previewNewExperiment, type NewExperiment } from "./experiments/create.js";
