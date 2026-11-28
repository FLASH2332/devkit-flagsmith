import { startServer } from "@flagsmith-devkit/mcp";

/** dist/mcp.js: the MCP server bundled with the extension. `node dist/mcp.js --cwd <workspace root>`. */
const args = process.argv.slice(2);
const i = args.indexOf("--cwd");
const cwd = i >= 0 ? args[i + 1] : args.find((a) => a.startsWith("--cwd="))?.slice("--cwd=".length);

startServer({ cwd }).catch((err: unknown) => {
  console.error(`flagsmith-devkit mcp: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
