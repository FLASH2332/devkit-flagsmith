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
  const entry = { ...(target === "vscode" ? { type: "stdio" } : {}), command: "node", args: [serverPath, "--cwd", root] };
  return addServer(existing, target, MCP_SERVER_NAME, entry, true);
}

export const OFFICIAL_SERVER_NAME = "flagsmith";
export const OFFICIAL_HOSTED_URL = "https://mcp.flagsmith.com";
/** Port 8001, because a local Flagsmith API already uses 8000. */
export const OFFICIAL_LOCAL_URL = "http://localhost:8001/mcp";

export const isFlagsmithCloud = (apiUrl: string) => /^https:\/\/([a-z0-9-]+\.)*api\.flagsmith\.com(\/|$)/i.test(apiUrl);

/**
 * Command that runs Flagsmith's MCP server next to a self-hosted Flagsmith. A localhost API is
 * reached from inside the container as host.docker.internal.
 */
export function officialStartCommand(apiUrl: string): string {
  const api = apiUrl.replace(/\/api\/v1\/?$/, "").replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/i, "//host.docker.internal");
  return `docker run -d --name flagsmith-mcp -e FLAGSMITH_API_URL=${api} -e MCP_SERVER_URL=http://localhost:8001 -p 127.0.0.1:8001:8000 flagsmith/flagsmith-mcp:latest`;
}

/**
 * Add Flagsmith's own MCP server. Flagsmith Cloud uses the hosted server (sign in from the agent);
 * self-hosted uses a local container, with the key read from the environment, never written here.
 * An existing "flagsmith" entry is left alone.
 */
export function mergeOfficialMcpConfig(existing: string | undefined, target: McpConfigTarget, apiUrl: string): string {
  const entry = isFlagsmithCloud(apiUrl)
    ? { type: "http", url: OFFICIAL_HOSTED_URL }
    : { type: "http", url: OFFICIAL_LOCAL_URL, headers: { Authorization: "Api-Key ${FLAGSMITH_ADMIN_KEY:-}" } };
  return addServer(existing, target, OFFICIAL_SERVER_NAME, entry, false);
}

function addServer(existing: string | undefined, target: McpConfigTarget, name: string, entry: object, replace: boolean): string {
  let config: Record<string, unknown> = {};
  if (existing?.trim()) {
    const parsed: unknown = JSON.parse(existing);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("existing file is not a JSON object");
    config = parsed as Record<string, unknown>;
  }
  const { key } = MCP_TARGETS[target];
  const current = config[key];
  const servers = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  const next = !replace && name in servers ? servers : { ...servers, [name]: entry };
  return JSON.stringify({ ...config, [key]: next }, null, 2) + "\n";
}
