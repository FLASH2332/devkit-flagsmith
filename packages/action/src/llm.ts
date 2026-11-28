import * as core from "@actions/core";
import { createLlm, DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL, GITHUB_MODELS_BASE_URL, LlmClient } from "@flagsmith-devkit/core";

export interface LlmInputs {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  useGithubModels?: boolean;
  githubToken?: string;
}

export const GITHUB_MODELS_DEFAULT_MODEL = "openai/gpt-4o-mini";

/**
 * Pick the model: explicit `llm-api-key` → GitHub Models (opt-in, job token) → DEVKIT_LLM_* env → none.
 * Null means "no model": every mode then runs its rule-based path or skips.
 */
export function selectLlm(inputs: LlmInputs, env: NodeJS.ProcessEnv = process.env): LlmClient | null {
  const apiKey = inputs.apiKey?.trim();
  if (apiKey) {
    return new LlmClient({
      apiKey,
      baseUrl: (inputs.baseUrl?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, ""),
      model: inputs.model?.trim() || DEFAULT_LLM_MODEL,
    });
  }
  if (inputs.useGithubModels && inputs.githubToken) {
    return new LlmClient({
      apiKey: inputs.githubToken,
      baseUrl: GITHUB_MODELS_BASE_URL,
      model: inputs.model?.trim() || GITHUB_MODELS_DEFAULT_MODEL,
    });
  }
  return createLlm(env);
}

/** `selectLlm` from the Action inputs; masks the key in logs. */
export function llmFromInputs(): LlmClient | null {
  const llm = selectLlm({
    apiKey: core.getInput("llm-api-key"),
    baseUrl: core.getInput("llm-base-url"),
    model: core.getInput("llm-model"),
    useGithubModels: (core.getInput("use-github-models") || "false").toLowerCase() === "true",
    githubToken: core.getInput("github-token"),
  });
  if (llm) {
    core.setSecret(llm.config.apiKey);
    core.info(`Model: ${llm.config.model} at ${llm.config.baseUrl}`);
  } else core.info("No model configured; using rule-based behaviour.");
  return llm;
}
