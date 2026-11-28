import type { ZodType } from "zod";

/** Any OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter, Groq, GitHub Models, Ollama, ...). */
export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export const DEFAULT_LLM_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_LLM_MODEL = "gpt-4o-mini";
export const GITHUB_MODELS_BASE_URL = "https://models.github.ai/inference";

/** Model settings from DEVKIT_LLM_* variables, or null when no key is set (callers then skip the model). */
export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  const apiKey = env.DEVKIT_LLM_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.DEVKIT_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, ""),
    model: env.DEVKIT_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL,
  };
}

/** Pull a JSON object out of a model reply: plain JSON, a ```json fence, or the first {...} block. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1]! : text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error("no JSON object in reply");
  }
}

export class LlmClient {
  /** Last failure reason, for "model skipped because ..." messages. */
  lastError?: string;

  constructor(
    readonly config: LlmConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /**
   * Ask for a JSON reply and validate it. Returns null on any failure (network, HTTP error,
   * bad JSON, schema mismatch) so callers fall back to their rule-based result.
   */
  async completeJson<T>(system: string, user: string, schema: ZodType<T, any, any>, opts: { maxTokens?: number } = {}): Promise<T | null> {
    this.lastError = undefined;
    try {
      const res = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0.2,
          max_tokens: opts.maxTokens ?? 2000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: `${system}\nReply with a single JSON object only.` },
            { role: "user", content: user },
          ],
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`model API returned ${res.status}: ${text.slice(0, 200)}`);
      const content = (JSON.parse(text) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
      if (!content) throw new Error("empty model reply");
      const parsed = schema.safeParse(extractJson(content));
      if (!parsed.success) throw new Error(`model reply did not match the expected shape: ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    } catch (err) {
      this.lastError = (err as Error).message;
      return null;
    }
  }
}

/** A client from DEVKIT_LLM_* variables, or null when no model is configured. */
export function createLlm(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): LlmClient | null {
  const cfg = llmConfigFromEnv(env);
  return cfg ? new LlmClient(cfg, fetchImpl) : null;
}
