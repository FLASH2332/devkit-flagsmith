import { defineConfig } from "tsup";

export default defineConfig({
  // extension.js is the extension; mcp.js is the stdio MCP server it registers (also usable from .mcp.json).
  entry: { extension: "src/extension.ts", mcp: "src/mcp-entry.ts" },
  format: ["cjs"],
  platform: "node",
  target: "node20",
  external: ["vscode"],
  // Bundle everything except the vscode API so the .vsix needs no node_modules.
  noExternal: [/^(?!vscode$).*/],
  sourcemap: true,
  clean: true,
});
