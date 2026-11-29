import { describe, expect, it } from "vitest";
import { selectNewIssues, planWithAgentPrompt } from "../../src/agent/issues.js";
import { mergeMcpConfig, mergeOfficialMcpConfig, officialStartCommand } from "../../src/agent/mcp-config.js";

describe("mergeMcpConfig", () => {
  it("creates a Claude Code / Cursor config", () => {
    expect(JSON.parse(mergeMcpConfig(undefined, "claude", "/ext/dist/mcp.js", "/repo"))).toEqual({
      mcpServers: { "flagsmith-devkit": { command: "node", args: ["/ext/dist/mcp.js", "--cwd", "/repo"] } },
    });
  });

  it("keeps other servers and keys, and replaces an old DevKit entry", () => {
    const existing = JSON.stringify({ other: 1, mcpServers: { github: { command: "gh" }, "flagsmith-devkit": { command: "old" } } });
    const merged = JSON.parse(mergeMcpConfig(existing, "claude", "/new/mcp.js", "/repo"));
    expect(merged.other).toBe(1);
    expect(merged.mcpServers.github).toEqual({ command: "gh" });
    expect(merged.mcpServers["flagsmith-devkit"].args[0]).toBe("/new/mcp.js");
  });

  it("writes the VS Code format under `servers` with type stdio", () => {
    const merged = JSON.parse(mergeMcpConfig('{"inputs":[]}', "vscode", "/ext/mcp.js", "/repo"));
    expect(merged).toEqual({ inputs: [], servers: { "flagsmith-devkit": { type: "stdio", command: "node", args: ["/ext/mcp.js", "--cwd", "/repo"] } } });
  });

  it("refuses to overwrite a file that is not a JSON object", () => {
    expect(() => mergeMcpConfig("[1]", "claude", "x", "y")).toThrow(/not a JSON object/);
    expect(() => mergeMcpConfig("{ // comment\n}", "claude", "x", "y")).toThrow();
  });
});

describe("Flagsmith's official server", () => {
  it("uses the hosted server for Flagsmith Cloud, with no key", () => {
    const config = JSON.parse(mergeOfficialMcpConfig(undefined, "claude", "https://api.flagsmith.com/api/v1"));
    expect(config.mcpServers.flagsmith).toEqual({ type: "http", url: "https://mcp.flagsmith.com" });
  });

  it("uses a local container for self-hosted and keeps an existing entry", () => {
    const local = "http://localhost:8000/api/v1";
    const config = JSON.parse(mergeOfficialMcpConfig('{"mcpServers":{"a":{}}}', "claude", local));
    expect(config.mcpServers.flagsmith.url).toBe("http://localhost:8001/mcp");
    expect(config.mcpServers.flagsmith.headers.Authorization).toContain("${FLAGSMITH_ADMIN_KEY");
    expect(Object.keys(config.mcpServers)).toEqual(["a", "flagsmith"]);
    const mine = '{"mcpServers":{"flagsmith":{"url":"mine"}}}';
    expect(JSON.parse(mergeOfficialMcpConfig(mine, "claude", local)).mcpServers.flagsmith.url).toBe("mine");
    expect(officialStartCommand(local)).toContain("FLAGSMITH_API_URL=http://host.docker.internal:8000 ");
  });
});

describe("selectNewIssues", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const issues = [
    { number: 1, createdAt: "2026-11-01T00:00:00Z" },
    { number: 2, createdAt: "2026-11-28T09:00:00Z" },
  ];

  it("first run: only issues from the last 24h are new, all are marked seen", () => {
    expect(selectNewIssues(issues, undefined, now)).toEqual({ fresh: [issues[1]], seen: [1, 2] });
  });

  it("later runs: anything not seen is new, regardless of age", () => {
    const r = selectNewIssues([...issues, { number: 3, createdAt: "2020-01-01T00:00:00Z" }], [1, 2], now);
    expect(r.fresh.map((i) => i.number)).toEqual([3]);
    expect(r.seen).toEqual([1, 2, 3]);
  });

  it("builds the agent prompt", () => {
    expect(planWithAgentPrompt(7, "https://github.com/o/r/issues/7")).toContain("GitHub issue #7 (https://github.com/o/r/issues/7)");
  });
});
