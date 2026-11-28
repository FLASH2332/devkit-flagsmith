export const MCP_SERVER_NAME = "flagsmith-devkit";

export type McpConfigTarget = "claude" | "vscode";

/** Where each client reads its config and the key that holds the servers. */
export const MCP_TARGETS: Record<McpConfigTarget, { file: string; key: "mcpServers" | "servers" }> = {
  claude: { file: ".mcp.json", key: "mcpServers" }, // Claude Code and Cursor
  vscode: { file: ".vscode/mcp.json", key: "servers" },
};

/**
 * Add (or replace) the DevKit server in an MCP config file's text, keeping every other server and key.
 * Throws on a file that isn't a JSON object rather than overwrite it.
 */
export function mergeMcpConfig(existing: string | undefined, target: McpConfigTarget, serverPath: string, root: string): string {
  let config: Record<string, unknown> = {};
  if (existing?.trim()) {
    const parsed: unknown = JSON.parse(existing);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("existing file is not a JSON object");
    config = parsed as Record<string, unknown>;
  }
  const { key } = MCP_TARGETS[target];
  const current = config[key];
  const servers = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  const entry = { ...(target === "vscode" ? { type: "stdio" } : {}), command: "node", args: [serverPath, "--cwd", root] };
  return JSON.stringify({ ...config, [key]: { ...servers, [MCP_SERVER_NAME]: entry } }, null, 2) + "\n";
}
