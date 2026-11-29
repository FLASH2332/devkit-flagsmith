import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const WORKFLOW_FILE = ".github/workflows/devkit-agent.yml";
export const ACTION_REPO = "FLASH2332/devkit-flagsmith/packages/action";
export const WORKFLOW_SECRETS = ["FLAGSMITH_API_URL", "FLAGSMITH_ADMIN_KEY"];

/** GitHub workflow that runs DevKit in another repository. `workingDirectory` holds the DevKit config. */
export function renderWorkflow(opts: { ref?: string; workingDirectory?: string } = {}): string {
  const ref = opts.ref ?? "main";
  const dir = JSON.stringify(opts.workingDirectory || ".");
  const checkout = "      - uses: actions/checkout@v5\n";
  const job = (id: string, when: string, mode: string, extra = "") => `  ${id}:
    if: ${when}
    runs-on: ubuntu-latest
    steps:
${checkout}${extra}      - uses: ${ACTION_REPO}@${ref}
        with:
          mode: ${mode}
          working-directory: ${dir}
          flagsmith-api-url: \${{ secrets.FLAGSMITH_API_URL }}
          flagsmith-admin-key: \${{ secrets.FLAGSMITH_ADMIN_KEY }}
          llm-api-key: \${{ secrets.DEVKIT_LLM_API_KEY }}
          llm-base-url: \${{ vars.DEVKIT_LLM_BASE_URL }}
          llm-model: \${{ vars.DEVKIT_LLM_MODEL }}
`;
  return `# Flagsmith DevKit. Required secrets: ${WORKFLOW_SECRETS.join(", ")} (reachable from the runner).
# Optional model: secret DEVKIT_LLM_API_KEY, variables DEVKIT_LLM_BASE_URL and DEVKIT_LLM_MODEL.
name: Flagsmith DevKit

on:
  pull_request:
  issue_comment:
    types: [created]
  issues:
    types: [labeled]
  schedule:
    - cron: "0 6 * * 1"
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write
  issues: write

jobs:
${job("review", "github.event_name == 'pull_request'", "check", "        with:\n          fetch-depth: 0\n")}
${job("flag-command", "github.event_name == 'issue_comment' && contains(github.event.comment.body, '/flag ')", "flag-command")}
${job("feature-issue", "github.event_name == 'issues' && github.event.label.name == 'feature'", "feature-issue")}
${job("stale-cleanup", "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'", "stale-cleanup")}`;
}

/** Write the workflow unless the file exists. */
export function writeWorkflow(repoRoot: string, opts: { ref?: string; workingDirectory?: string } = {}): boolean {
  const path = join(repoRoot, WORKFLOW_FILE);
  if (existsSync(path)) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderWorkflow(opts));
  return true;
}
