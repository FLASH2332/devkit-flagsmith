import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node20",
  noExternal: ["@flagsmith-devkit/core"],
  banner: { js: "#!/usr/bin/env node" },
  clean: true,
});
