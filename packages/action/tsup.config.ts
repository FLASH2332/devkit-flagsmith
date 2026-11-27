import { defineConfig } from "tsup";

// GitHub runs dist/index.js directly, so bundle every dependency into one file.
export default defineConfig({
  entry: ["src/main.ts"],
  outDir: "dist",
  format: ["cjs"],
  platform: "node",
  target: "node20",
  noExternal: [/.*/],
  outExtension: () => ({ js: ".js" }),
  clean: true,
});
