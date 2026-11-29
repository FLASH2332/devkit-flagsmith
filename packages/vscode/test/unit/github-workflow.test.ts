import { describe, expect, it } from "vitest";
import { commitWorkflow, openWorkflowPullRequest } from "../../src/github-workflow.js";

function github(existing = false) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.github.com/repos/o/r", "");
    calls.push(`${init.method} ${path}`);
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (path === "") return reply(200, { default_branch: "main" });
    if (init.method === "GET" && path.startsWith("/contents/")) return existing ? reply(200, {}) : reply(404, {});
    if (path === "/git/ref/heads/main") return reply(200, { object: { sha: "abc" } });
    if (init.method === "PUT") return reply(201, { content: { html_url: "file-url" } });
    if (path === "/pulls") return reply(201, { html_url: "pr-url" });
    return reply(201, {});
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const target = { repo: "o/r", token: "t", content: "name: x\n" };

describe("workflow push", () => {
  it("opens a pull request from a new branch", async () => {
    const gh = github();
    expect(await openWorkflowPullRequest(target, gh.fetchImpl)).toBe("pr-url");
    expect(gh.calls).toContain("POST /git/refs");
    expect(gh.calls.at(-1)).toBe("POST /pulls");
  });

  it("commits to the default branch", async () => {
    expect(await commitWorkflow(target, github().fetchImpl)).toBe("file-url");
  });

  it("never overwrites an existing workflow", async () => {
    const gh = github(true);
    await expect(commitWorkflow(target, gh.fetchImpl)).rejects.toThrow(/already exists/);
    expect(gh.calls.some((c) => c.startsWith("PUT"))).toBe(false);
  });
});
