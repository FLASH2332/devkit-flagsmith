import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const tsxCli = createRequire(import.meta.url).resolve("tsx/cli");
const cliEntry = join(dirname(fileURLToPath(import.meta.url)), "../src/index.ts");
const NO_MODEL = "No model configured";

let dir: string;

/** Runs `devkit propose-feature --file request.md` in `dir` with no DEVKIT_LLM_* in the real environment. */
function proposeFeature() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("DEVKIT_LLM_") || k.startsWith("FLAGSMITH_")) delete env[k];
  const r = spawnSync(process.execPath, [tsxCli, cliEntry, "propose-feature", "--file", "request.md"], {
    cwd: dir,
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  return `${r.stdout}${r.stderr}`;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "devkit-propose-env-"));
  // Port 9 is closed: anything after the model check fails fast without reaching a real service.
  writeFileSync(join(dir, ".flagsmith-devkit.json"), JSON.stringify({ apiUrl: "http://127.0.0.1:9/api/v1", projectId: 1 }));
  writeFileSync(join(dir, "request.md"), "Express pay\n\nOne-click pay for returning users.\n");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("propose-feature model config", () => {
  it("reads DEVKIT_LLM_API_KEY from .env", () => {
    writeFileSync(join(dir, ".env"), "FLAGSMITH_ADMIN_KEY=k\nDEVKIT_LLM_API_KEY=test-key\nDEVKIT_LLM_BASE_URL=http://127.0.0.1:9/v1\n");
    expect(proposeFeature()).not.toContain(NO_MODEL);
  }, 70_000);

  it("still says no model is configured when no key is set anywhere", () => {
    writeFileSync(join(dir, ".env"), "FLAGSMITH_ADMIN_KEY=k\n");
    expect(proposeFeature()).toContain(NO_MODEL);
  }, 70_000);
});
