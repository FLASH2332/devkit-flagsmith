import { startServer } from "./server.js";

/** `devkit-mcp [--cwd <dir>]`: stdio MCP server for the DevKit workspace at cwd. */
const args = process.argv.slice(2);
const i = args.indexOf("--cwd");
const cwd = i >= 0 ? args[i + 1] : args.find((a) => a.startsWith("--cwd="))?.slice("--cwd=".length);

if ((i >= 0 || cwd !== undefined) && (!cwd || cwd.startsWith("--"))) {
  console.error("devkit-mcp: --cwd needs a directory, e.g. --cwd ./my-app");
  process.exit(1);
}

startServer({ cwd }).catch((err: unknown) => {
  console.error(`devkit-mcp: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
