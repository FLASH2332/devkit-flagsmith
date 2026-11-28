import type { Command } from "commander";
import { startServer } from "@flagsmith-devkit/mcp";
import type { GlobalOptions } from "../context.js";

/** Starts the MCP server over stdio. Nothing may be written to stdout: it is the transport. */
export function registerMcp(program: Command) {
  program
    .command("mcp")
    .description("Start the Flag Agent MCP server (stdio)")
    .action(async () => {
      await startServer({ cwd: program.opts<GlobalOptions>().cwd ?? process.cwd() });
    });
}
