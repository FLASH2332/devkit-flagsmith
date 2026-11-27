import { initFlags } from "@flagsmith-devkit/sdk";

// Local file -> Flagsmith -> default. See .flagsmith-local.json (gitignored).
const flags = await initFlags({ environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY ?? "" });

export const isFeatureEnabled = (key: string): boolean => flags.isFeatureEnabled(key);
export const getValue = (key: string) => flags.getValue(key);
