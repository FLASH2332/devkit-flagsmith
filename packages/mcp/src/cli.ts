import { startServer } from "./server.js";

/** `devkit-mcp [--cwd <dir>]`: stdio MCP server for the DevKit workspace at cwd. */
const args = process.argv.slice(2);
const i = args.indexOf("--cwd");
const cwd = i >= 0 ? args[i + 1] : args.find((a) => a.startsWith("--cwd="))?.slice("--cwd=".length);

startServer({ cwd }).catch((err: unknown) => {
  console.error(`devkit-mcp: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
