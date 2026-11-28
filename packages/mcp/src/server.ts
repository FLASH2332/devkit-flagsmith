import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  createClient,
  createLlm,
  getSnapshot,
  loadWorkspace,
  scanWorkspace,
  type FlagRef,
  type FlagSnapshot,
  type FlagsmithClient,
  type LlmClient,
  type Workspace,
} from "@flagsmith-devkit/core";
import type { ToolContext } from "./context.js";
import { registerPrompts } from "./prompts.js";
import { registerProposeTools } from "./tools/propose.js";
import { registerReadTools } from "./tools/read.js";

export interface ServerDeps {
  client?: FlagsmithClient;
  snapshot?: (refresh?: boolean) => Promise<FlagSnapshot>;
  refs?: (snapshot: FlagSnapshot) => Promise<FlagRef[]>;
  llm?: LlmClient | null;
  now?: () => Date;
}

const INSTRUCTIONS = `Flagsmith DevKit: feature flags for this project.
- Read tools (list_flags, get_flag, find_references, stale_report, risk_scan, ...) are safe; call them freely.
- No tool changes Flagsmith directly. All changes go through propose_* tools, which write a pending plan; a human approves it in VS Code or with \`devkit plan approve <id>\`. Check get_plan and only report a change as done when its status is "applied".
- For multi-step jobs (feature from an issue, risky diffs, stale cleanup, incidents, release notes), use the prompts.`;

/** MCP server over the workspace's flags. Read tools plus propose tools; there is deliberately no apply tool. */
export function createServer(ws: Workspace, deps: ServerDeps = {}): McpServer {
  let client = deps.client;
  let llm = deps.llm;
  const ctx: ToolContext = {
    ws,
    client: () => (client ??= createClient(ws)),
    snapshot: deps.snapshot ?? ((refresh) => getSnapshot(ws, ctx.client(), { refresh })),
    refs: deps.refs ?? ((snapshot) => scanWorkspace(ws.root, ws.config, snapshot.flags.map((f) => f.name))),
    llm: () => (llm === undefined ? (llm = createLlm()) : llm),
    now: deps.now ?? (() => new Date()),
  };
  const server = new McpServer({ name: "flagsmith-devkit", version: "0.1.0" }, { instructions: INSTRUCTIONS });
  registerReadTools(server, ctx);
  registerProposeTools(server, ctx);
  registerPrompts(server);
  return server;
}

/** Load the workspace and serve over stdio. stdout belongs to the transport; log to stderr only. */
export async function startServer(opts: { cwd?: string } = {}): Promise<void> {
  const ws = loadWorkspace(opts.cwd ?? process.cwd());
  const server = createServer(ws);
  await server.connect(new StdioServerTransport());
  console.error(`flagsmith-devkit MCP server ready (${ws.root})`);
}
