import { defineConfig } from "tsup";

// Core's CommonJS deps (yaml, fast-glob) get bundled into ESM output and call require(); give them one.
const requireShim = 'import { createRequire as __devkitCreateRequire } from "node:module"; const require = __devkitCreateRequire(import.meta.url);';

const shared = {
  format: ["esm"] as const,
  platform: "node" as const,
  target: "node20",
  noExternal: ["@flagsmith-devkit/core"],
};

export default defineConfig([
  { ...shared, entry: ["src/index.ts"], banner: { js: requireShim } },
  { ...shared, entry: ["src/cli.ts"], banner: { js: `#!/usr/bin/env node\n${requireShim}` } },
]);
