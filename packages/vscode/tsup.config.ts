import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/extension.ts"],
  format: ["cjs"],
  platform: "node",
  target: "node20",
  external: ["vscode"],
  // Bundle everything except the vscode API so the .vsix needs no node_modules.
  noExternal: [/^(?!vscode$).*/],
  sourcemap: true,
  clean: true,
});
