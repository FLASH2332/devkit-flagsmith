import { defineConfig } from "tsup";

// Core's CommonJS deps (yaml, fast-glob) get bundled into ESM output and call require(); give them one.
const requireShim = 'import { createRequire as __devkitCreateRequire } from "node:module"; const require = __devkitCreateRequire(import.meta.url);';

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node20",
  noExternal: ["@flagsmith-devkit/core", "@flagsmith-devkit/mcp"],
  banner: { js: `#!/usr/bin/env node\n${requireShim}` },
  clean: true,
});
