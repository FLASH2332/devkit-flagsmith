import { z } from "zod";

export const CONFIG_FILE = ".flagsmith-devkit.json";
export const DEPS_FILE = "flags.deps.yaml";
export const EXPERIMENTS_FILE = "flags.experiments.yaml";
export const LOCAL_FILE = ".flagsmith-local.json";

/** Function names whose first string argument is a flag key. */
export const DEFAULT_FUNCTIONS = [
  "isFeatureEnabled",
  "hasFeature",
  "getValue",
  "getFeatureValue",
  "getFlag",
  "useFlag",
  "is_feature_enabled",
  "get_feature_value",
];

/** .flagsmith-devkit.json */
export const DevkitConfigSchema = z.object({
  $schema: z.string().optional(),
  apiUrl: z.string().url().default("http://localhost:8000/api/v1"),
  dashboardUrl: z.string().url().optional(),
  projectId: z.number().int().positive(),
  environments: z.array(z.string()).optional(),
  defaultEnvironment: z.string().optional(),
  scan: z
    .object({
      include: z.array(z.string()).default(["**/*.{ts,tsx,js,jsx,mjs,cjs,py}"]),
      exclude: z.array(z.string()).default(["**/node_modules/**", "**/dist/**", "**/*.generated.*"]),
      functions: z.array(z.string()).default([]),
    })
    .default({}),
  codegen: z
    .object({
      typescript: z.string().optional(),
      python: z.string().optional(),
      constName: z.string().default("FLAGS"),
    })
    .default({}),
  stale: z.object({ maxAgeDays: z.number().int().positive().default(90) }).default({}),
  expiry: z.object({ warnDays: z.number().int().nonnegative().default(7) }).default({}),
  ownership: z.object({ required: z.boolean().default(false) }).default({}),
  cache: z.object({ ttlSeconds: z.number().int().nonnegative().default(30) }).default({}),
  testgen: z
    .object({
      outDir: z.string().default("src/__flags__"),
      framework: z.enum(["vitest", "jest"]).default("vitest"),
      /** Module that exports mockFlags (the DevKit SDK, or your own wrapper). */
      sdkImport: z.string().default("@flagsmith-devkit/sdk"),
    })
    .default({}),
  watch: z
    .object({
      intervalSeconds: z.number().int().positive().default(15),
      /** Metric rules for `devkit suggest` and `devkit watch --rule <flag>`. */
      rules: z
        .array(
          z.object({
            flag: z.string(),
            env: z.string(),
            url: z.string().url(),
            /** JSON field (dot path) holding the value; ignored if the endpoint returns a bare number. */
            metric: z.string().default("value"),
            offAbove: z.number().optional(),
            onBelow: z.number().optional(),
            samples: z.number().int().positive().default(3),
          }),
        )
        .default([]),
    })
    .default({}),
  /** Applying an agent plan that touches one of these needs an extra confirmation. */
  protectedEnvironments: z.array(z.string()).default(["production"]),
  /** Team flag conventions, checked by the agent's hygiene report. */
  conventions: z
    .object({
      namePattern: z.string().default("^[a-z][a-z0-9_]*$"),
      requireDescription: z.boolean().default(true),
      requireOwner: z.boolean().default(false),
      maxAgeDays: z.number().int().positive().optional(),
    })
    .default({}),
  /** Paths the risk scan treats as sensitive. */
  risk: z
    .object({
      sensitivePaths: z
        .array(z.string())
        .default(["**/payment*/**", "**/billing/**", "**/auth/**", "**/*migration*/**", "**/pricing/**", "**/checkout/**"]),
    })
    .default({}),
  github: z
    .object({
      /** owner/name; derived from the git remote when unset. */
      repo: z.string().optional(),
      featureLabel: z.string().default("feature"),
    })
    .default({}),
  experimentResults: z.object({ file: z.string().default("flags.experiments.results.json") }).default({}),
});
export type DevkitConfig = z.infer<typeof DevkitConfigSchema>;

/** flags.deps.yaml — `child` may only be on where `requires` is on. */
export const DepsFileSchema = z.object({
  rules: z
    .array(
      z.object({
        child: z.string(),
        requires: z.union([z.string(), z.array(z.string())]).transform((v) => (Array.isArray(v) ? v : [v])),
        note: z.string().optional(),
      }),
    )
    .default([]),
});
export type DepsFile = z.infer<typeof DepsFileSchema>;

/** flags.experiments.yaml */
export const ExperimentsFileSchema = z.object({
  experiments: z
    .array(
      z.object({
        name: z.string(),
        flags: z.array(z.string()).min(1),
        owner: z.string().optional(),
        status: z.enum(["draft", "running", "done"]).default("running"),
        /** Extra paths (globs) the experiment touches, on top of files referencing its flags. */
        paths: z.array(z.string()).default([]),
        /** Components the experiment changes (inferred from flag checks too). */
        components: z.array(z.string()).default([]),
        /** Routes the experiment changes, e.g. /checkout (inferred from app/ and pages/ files too). */
        routes: z.array(z.string()).default([]),
        /**
         * Mutually exclusive layer. Experiments in the same layer never run on the same user:
         * each identity is hashed into one experiment of the layer and gets the trait layer_<layer>=<experiment>.
         */
        layer: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
      }),
    )
    .default([]),
});
export type ExperimentsFile = z.infer<typeof ExperimentsFileSchema>;

/** .flagsmith-local.json — forced values for local development. */
export const LocalOverridesSchema = z.record(z.union([z.boolean(), z.string(), z.number()]));
export type LocalOverrides = z.infer<typeof LocalOverridesSchema>;
