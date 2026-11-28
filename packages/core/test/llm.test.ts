import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createLlm, llmConfigFromEnv } from "../src/index.js";

const schema = z.object({ flag: z.string() });

function reply(content: string, status = 200) {
  return (async () =>
    new Response(status === 200 ? JSON.stringify({ choices: [{ message: { content } }] }) : "boom", { status })) as unknown as typeof fetch;
}

describe("llm client", () => {
  it("llmConfigFromEnv null without key", () => {
    expect(llmConfigFromEnv({})).toBeNull();
    expect(llmConfigFromEnv({ DEVKIT_LLM_API_KEY: "k", DEVKIT_LLM_BASE_URL: "http://localhost:11434/v1/" })).toEqual({
      apiKey: "k",
      baseUrl: "http://localhost:11434/v1",
      model: "gpt-4o-mini",
    });
  });

  it("completeJson parses fenced JSON", async () => {
    const llm = createLlm({ DEVKIT_LLM_API_KEY: "k" }, reply('Sure:\n```json\n{"flag":"payments_v2"}\n```'))!;
    expect(await llm.completeJson("s", "u", schema)).toEqual({ flag: "payments_v2" });
  });

  it("completeJson returns null on invalid JSON", async () => {
    const llm = createLlm({ DEVKIT_LLM_API_KEY: "k" }, reply("I think you should add a flag."))!;
    expect(await llm.completeJson("s", "u", schema)).toBeNull();
    expect(llm.lastError).toBeTruthy();
  });

  it("completeJson returns null on HTTP 500", async () => {
    const llm = createLlm({ DEVKIT_LLM_API_KEY: "k" }, reply("", 500))!;
    expect(await llm.completeJson("s", "u", schema)).toBeNull();
    expect(llm.lastError).toMatch(/500/);
  });

  it("completeJson returns null on schema mismatch", async () => {
    const llm = createLlm({ DEVKIT_LLM_API_KEY: "k" }, reply('{"name":"x"}'))!;
    expect(await llm.completeJson("s", "u", schema)).toBeNull();
  });
});
