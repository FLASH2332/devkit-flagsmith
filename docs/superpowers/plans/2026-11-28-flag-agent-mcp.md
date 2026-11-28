# Flagsmith Flag Agent (MCP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add a model-agnostic Flagsmith agent to DevKit: an MCP server whose write tools only create pending plans, human approval in VS Code and the CLI, and optional-model GitHub automation.

**Architecture:** All logic lives in `@flagsmith-devkit/core` (plans, analysis, optional LLM client). New `packages/mcp` wraps core as MCP tools and prompts. CLI, VS Code and the Action are thin surfaces over the same core functions.

**Tech Stack:** TypeScript (ESM, Node 20+), pnpm workspace (run via `corepack pnpm`), zod 3, vitest, tsup, `@modelcontextprotocol/sdk`, commander, VS Code API, `@actions/core` / `@actions/github`.

**Spec:** `docs/superpowers/specs/2026-11-28-flag-agent-mcp-design.md`

## Global Constraints

- Agents never apply changes: the MCP server has no apply/approve tool.
- Plans live in `.flagsmith-devkit/plans/<id>.json`, and `.flagsmith-devkit/` is gitignored.
- `protectedEnvironments` config default `["production"]`. Applying a plan that touches one needs an extra confirmation (VS Code modal / CLI `--yes-production`).
- Model config env vars: `DEVKIT_LLM_API_KEY`, `DEVKIT_LLM_BASE_URL`, `DEVKIT_LLM_MODEL`. OpenAI-compatible `/chat/completions`. No key means `null` client, and every caller has a no-model path. A bad model reply falls back to the rule result.
- GitHub Models: base URL `https://models.github.ai/inference`, token = `GITHUB_TOKEN`, only when the Action input `use-github-models: true`.
- `/flag approve` acts only for `author_association` in OWNER, MEMBER, COLLABORATOR. It never checks out or runs PR code. Auto-wrap commits only for same-repo branches.
- New flags from the agent are on in development only (environment name matching `/^dev/i`) and off elsewhere.
- No new runtime deps in core beyond what's present. `@modelcontextprotocol/sdk` only in `packages/mcp`.
- Subagents do not commit. The controller commits after each wave.
- Every task appends what needs a live check to `docs/agent/TESTING.md`.

## Status (Nov 28, 22:00 IST)

| Task | State |
|---|---|
| 1-2 Plans, approval, write APIs, LLM client | Done |
| 3-4 Read-side and review analysis | Done, reviewed, fixed |
| 5 MCP server | Done, reviewed, fixed |
| 6 CLI | Done, reviewed, fixed |
| 7 GitHub Action | Done, reviewed, fixed (live GitHub runs not tested) |
| 8 VS Code | Done, reviewed, fixed (UI needs a human check) |
| 9 Demo data and docs | Done |
| Whole-branch review | Done; fixes committed in 2b5061b. Segment-override format confirmed and fixed live |
| Live testing | MCP, plans and CLI passed on `agents-test`; VS Code, model and GitHub runs pending (`docs/agent/TESTING.md`) |

Changes from the plan:
- `devkit plan approve` needs an interactive terminal and a y/N confirmation, so an agent cannot approve its own plan.
- `applyPlan` accepts only pending plans and checks a fingerprint of what the person reviewed.
- The new-plan notification offers Review and Reject only.

## Review Focus

1. Approving a plan whose flag was deleted or renamed since it was proposed → the action fails with a clear message, the plan is marked `failed`, and earlier actions stay recorded. (Task 1 test `applyPlan records partial failure`.)
2. Model returns prose or invalid JSON → the rule-based result is used and no exception escapes. (Task 2 test `completeJson returns null on invalid JSON`.)
3. `/flag approve` from a commenter without write access, or with a name failing the naming rule → refusal reply, no API call. (Task 7 test `parseFlagCommand + canApprove`.)
4. Identity not found in Flagsmith when explaining → the explanation says so and shows the environment default. (Task 3 test `explain unknown identity`.)
5. Diff larger than the model limit → trimmed with a note, never a request error. (Task 4 test `trimDiff caps size`.)

---

## File map

```
packages/core/src/plans/types.ts        Plan, PlanAction, PlanStatus
packages/core/src/plans/store.ts        createPlan, listPlans, getPlan, setPlanStatus (fs)
packages/core/src/plans/apply.ts        applyPlan, planTouchesProtected
packages/core/src/plans/preview.ts      renderPlanPreview (markdown)
packages/core/src/api/segments.ts       listSegments, upsertSegmentOverride
packages/core/src/api/identities.ts     findIdentity, identityTraits, identityOverrides
packages/core/src/api/flags.ts          + setFlagValue, updateFlag (modify)
packages/core/src/llm/client.ts         createLlm, LlmClient.completeJson
packages/core/src/agent/explain.ts      explainFlagForIdentity, evaluateSegment
packages/core/src/agent/risk.ts         riskScan, trimDiff, suggestFlagName
packages/core/src/agent/hygiene.ts      hygieneReport
packages/core/src/agent/whats-live.ts   whatsLive
packages/core/src/agent/incident.ts     incidentSuspects, rolloutHealth
packages/core/src/agent/experiments.ts  ExperimentResultsSource, readExperimentResults, experimentReadout
packages/core/src/agent/review.ts       reviewChanges (rules + optional model merge)
packages/core/src/agent/feature.ts      proposeFeature (model) , renderFeatureProposal
packages/core/src/agent/github.ts       listFeatureRequests (REST via fetch)
packages/mcp/                           MCP server (stdio), tools, prompts
packages/cli/src/commands/plan.ts       devkit plan list|show|approve|reject
packages/cli/src/commands/review.ts     devkit review, devkit propose-feature
packages/vscode/src/agent/*.ts          MCP registration, plans tree + webview, feature request poller
packages/action/src/*                   review with model, flag-command mode
.github/workflows/devkit-agent.yml      example: PR review, /flag commands, feature issues, weekly stale
```

---

### Task 1: Plans, write APIs and config (controller does this, foundation for all others)

**Files:** create `plans/*`, `api/segments.ts`, `api/identities.ts`, stubs for every `agent/*.ts` and `llm/client.ts` (signatures below, bodies `throw new Error("not implemented")`); modify `api/flags.ts`, `config/schema.ts`, `index.ts`, root `.gitignore`. Test: `packages/core/test/plans.test.ts`.

**Interfaces (produces):**
```ts
type PlanStatus = "pending" | "approved" | "applied" | "rejected" | "failed";
type PlanAction =
  | { type: "create_flag"; flag: string; description?: string; enableIn?: string[] }
  | { type: "toggle"; flag: string; environment: string; enabled: boolean }
  | { type: "set_value"; flag: string; environment: string; value: string | number | boolean | null }
  | { type: "segment_override"; flag: string; environment: string; segment: string; enabled: boolean; value?: string | number | boolean | null }
  | { type: "delete_flag"; flag: string }
  | { type: "update_flag"; flag: string; description?: string; tags?: string[] };
interface Plan { id: string; title: string; reason: string; source: string; createdAt: string; status: PlanStatus;
  actions: PlanAction[]; preview: string; evidence?: string; results?: { action: number; ok: boolean; message: string }[]; error?: string; decidedAt?: string; }
createPlan(ws: Workspace, snapshot: FlagSnapshot, refs: FlagRef[], input: { title: string; reason: string; source: string; actions: PlanAction[]; evidence?: string }): Plan
listPlans(ws: Workspace, status?: PlanStatus): Plan[]          // newest first
getPlan(ws: Workspace, id: string): Plan | undefined
setPlanStatus(ws: Workspace, id: string, status: PlanStatus, patch?: Partial<Plan>): Plan
planTouchesProtected(ws: Workspace, plan: Plan): string[]       // protected env names touched; delete_flag touches all
applyPlan(ws: Workspace, client: FlagsmithClient, id: string, opts?: { confirmProtected?: boolean }): Promise<Plan>
renderPlanPreview(snapshot: FlagSnapshot, refs: FlagRef[], actions: PlanAction[]): string
plansDir(ws: Workspace): string
// config additions
protectedEnvironments: string[] default ["production"]
conventions: { namePattern: string default "^[a-z][a-z0-9_]*$", requireDescription: boolean default true, requireOwner: boolean default false, maxAgeDays?: number }
risk: { sensitivePaths: string[] default ["**/payment*/**","**/billing/**","**/auth/**","**/*migration*/**","**/pricing/**","**/checkout/**"] }
github: { repo?: string; featureLabel: string default "feature" }
experiments: { resultsFile: string default "flags.experiments.results.json" }
// api additions
setFlagValue(client, envKey, featureStateId, value): Promise<ApiFeatureState>
updateFlag(client, projectId, featureId, patch: { description?: string }): Promise<ApiFeature>
listSegments(client, projectId): Promise<ApiSegment[]>
upsertSegmentOverride(client, opts: { projectId; environmentId; envKey; featureId; segmentId; enabled; value? }): Promise<void>
findIdentity(client, envKey, identifier): Promise<{ id: number; identifier: string } | undefined>
identityTraits(client, envKey, identityId): Promise<Record<string, string | number | boolean>>
identityOverrides(client, envKey, identityId): Promise<ApiFeatureState[]>
```

- [x] Write `plans.test.ts`: `createPlan writes pending plan with preview`, `listPlans filters by status`, `planTouchesProtected detects production`, `applyPlan refuses protected without confirm`, `applyPlan records partial failure` (fake client: first action ok, second 404 → status `failed`, results length 2, first ok true), `applyPlan rejects non-approved`... note: applyPlan accepts `pending` or `approved` (approval and apply are the same human step) but refuses `applied`/`rejected`.
- [x] Run, see failures; implement; run `corepack pnpm --filter @flagsmith-devkit/core test` → pass; `corepack pnpm -r typecheck` → pass.
- [x] Plan ids: `YYYYMMDD-HHMMSS-<4 hex>`. Writes are atomic (write tmp then rename).

### Task 2: Optional LLM client

**Files:** `packages/core/src/llm/client.ts`, test `packages/core/test/llm.test.ts`.

**Interfaces:**
```ts
interface LlmConfig { apiKey: string; baseUrl: string; model: string }
llmConfigFromEnv(env = process.env): LlmConfig | null   // null when DEVKIT_LLM_API_KEY unset; baseUrl default https://api.openai.com/v1, model default gpt-4o-mini
class LlmClient { constructor(cfg: LlmConfig, fetchImpl?: typeof fetch);
  completeJson<T>(system: string, user: string, schema: ZodType<T>, opts?: { maxTokens?: number }): Promise<T | null> }
createLlm(env?): LlmClient | null
```
- [x] Tests: `llmConfigFromEnv null without key`, `completeJson parses fenced JSON`, `completeJson returns null on invalid JSON`, `completeJson returns null on HTTP 500` (no throw). Sends `response_format: {type:"json_object"}` and strips ``` fences before parsing.

### Task 3: Read-side agent analysis (parallel subagent A)

**Files:** `agent/explain.ts`, `agent/hygiene.ts`, `agent/whats-live.ts`, `agent/incident.ts`, `agent/experiments.ts`, `agent/github.ts`; tests `packages/core/test/agent-read.test.ts`.

**Interfaces:**
```ts
explainFlagForIdentity(client, snapshot, ws, opts: { flag: string; environment: string; identifier: string; traits?: Record<string, unknown> }): Promise<FlagExplanation>
interface FlagExplanation { flag; environment; identifier; identityFound: boolean; enabled: boolean; value: unknown;
  decidedBy: "identity_override" | "segment" | "environment_default"; segment?: string; steps: string[]; whatWouldChange: string[] }
evaluateSegment(segment: ApiSegment, traits: Record<string, unknown>, hashKey: string): boolean   // operators: EQUAL NOT_EQUAL GREATER_THAN GREATER_THAN_INCLUSIVE LESS_THAN LESS_THAN_INCLUSIVE CONTAINS NOT_CONTAINS REGEX IN IS_SET IS_NOT_SET PERCENTAGE_SPLIT MODULO
hygieneReport(snapshot, ws, opts?: { flags?: string[] }): Finding[]       // check id "hygiene"
whatsLive(snapshot, ws, opts: { since: string; client?: FlagsmithClient }): Promise<string>   // markdown: per env what's on, rollout %, plus git log --since merged commits mentioning flag keys
incidentSuspects(snapshot, refs, opts: { files?: string[]; sinceHours?: number }): { flag: string; score: number; reasons: string[] }[]
rolloutHealth(opts: { metricUrl: string; flag: string; environment: string; threshold: number; fetchImpl? }): Promise<{ on: number; off: number; delta: number; breached: boolean; raw: unknown }>  // metric JSON {on:{error_rate}, off:{error_rate}} or ?flag= query
interface ExperimentResult { experiment: string; flag: string; variants: { name: string; users: number; conversions: number; winProbability: number; lift: number; ci: [number, number] }[]; srmWarning: boolean; primaryMetric: string; updatedAt: string }
readExperimentResults(ws): ExperimentResult[]           // from config experiments.resultsFile; [] if missing
experimentReadout(r: ExperimentResult): { verdict: "winner" | "keep_running" | "no_difference"; winner?: string; summary: string }  // winner when top winProbability >= 0.95 and !srmWarning
listFeatureRequests(opts: { repo: string; token?: string; label: string; fetchImpl? }): Promise<{ number: number; title: string; body: string; url: string; createdAt: string }[]>
```
- [x] Tests: `explain identity override wins`, `explain segment match`, `explain unknown identity` (identityFound false → environment default), `evaluateSegment operators` (table), `hygieneReport flags bad names and missing description`, `incidentSuspects ranks recently changed flag near file first`, `experimentReadout picks winner at 95%`, `experimentReadout keeps running on SRM`.
- [x] PERCENTAGE_SPLIT hashing: match Flagsmith engine (`md5` of `"<segmentId>,<identityKey>"`, value = int(hex,16) % 9999 / 9998 * 100, compare `<=` threshold). If uncertain, label the step "percentage bucket (approximate)". Add a TESTING.md line.

### Task 4: Write-side agent analysis (parallel subagent B)

**Files:** `agent/risk.ts`, `agent/review.ts`, `agent/feature.ts`; test `packages/core/test/agent-review.test.ts`.

**Interfaces:**
```ts
interface RiskFinding { file: string; line?: number; score: number; reasons: string[]; source: "rules" | "model" | "both"; suggestedFlag?: string; existingFlag?: string; summary?: string; dismissed?: boolean }
riskScan(ws, refs: FlagRef[], opts: { base: string; snapshot: FlagSnapshot }): RiskFinding[]   // sensitive path globs, git log --since=90.days revert/hotfix count per file, skips files already referencing a flag in changed hunk
gitDiff(dir: string, base: string): string
trimDiff(diff: string, maxChars = 60000): string        // appends "\n[diff trimmed: N chars omitted]"
suggestFlagName(file: string, existing: string[]): string   // snake_case from path, e.g. src/payments/charge.ts -> payments_charge_v2 if payments_charge exists else payments_charge
reviewChanges(ws, snapshot, refs, opts: { base: string; llm: LlmClient | null }): Promise<{ findings: RiskFinding[]; hygiene: Finding[]; usedModel: boolean; modelError?: string }>
renderReviewMarkdown(r: Awaited<ReturnType<typeof reviewChanges>>, opts?: { approveHint?: boolean }): string
interface FeatureProposal { flag: string; summary: string; rollout: string[]; skeleton: { file: string; language: string; code: string }[]; risks: string[] }
proposeFeature(ws, snapshot, llm: LlmClient, issue: { title: string; body: string; number?: number }): Promise<FeatureProposal | null>
renderFeatureProposal(p: FeatureProposal, opts?: { approveHint?: boolean }): string
wrapWithModel(llm: LlmClient, file: { path: string; content: string }, finding: RiskFinding, flag: string, callName = "isFeatureEnabled"): Promise<string | null>  // returns new file content or null
```
- [x] Tests (fake LlmClient): `riskScan flags payments path`, `trimDiff caps size`, `suggestFlagName avoids collision`, `reviewChanges without model returns rules only`, `reviewChanges merges model confirm/drop/add` (model drops one, adds one → sources correct), `reviewChanges falls back when model returns null`, `proposeFeature validates flag name against conventions` (bad name from model gets normalized to snake_case).

### Task 5: MCP server (subagent C, after Tasks 1–4)

**Files:** `packages/mcp/{package.json,tsconfig.json,tsup.config.ts,src/index.ts,src/server.ts,src/tools/read.ts,src/tools/propose.ts,src/prompts.ts}`; test `packages/mcp/test/server.test.ts`.

- [x] Package `@flagsmith-devkit/mcp`, bin `devkit-mcp`, tsup bundles core (`noExternal`) like the CLI. Args: `--cwd <dir>`. Loads `.env` via core loader.
- [x] `createServer(ws: Workspace, deps?: { client?: FlagsmithClient }): McpServer` in `server.ts`, tool list exactly as the spec's tables: read tools `list_flags get_flag find_references stale_report env_diff explain_flag_for_identity risk_scan hygiene_report whats_live list_feature_requests incident_suspects rollout_health experiment_readout list_plans get_plan`; propose tools `propose_create_flag propose_toggle propose_segment_override propose_set_value propose_delete_flag propose_update_flag propose_kill_switch propose_experiment_rollout`; prompts `plan_feature_from_issue wrap_risky_changes cleanup_stale_flags fix_hygiene flag_ops incident_response release_notes experiment_ideation ai_config_variants`.
- [x] Propose tools validate flag/env/segment names against the snapshot before writing, and return text: `Plan <id> is waiting for approval.` + preview + `Approve it in VS Code (Flagsmith: Pending changes) or run: devkit plan approve <id>`.
- [x] Tool output is markdown text (tables), concise. Every tool description says whether it changes anything.
- [x] Test with the SDK's in-memory transport + `Client`: `lists all tools and no apply tool`, `propose_toggle writes a pending plan`, `propose_toggle rejects unknown flag`, `list_flags returns table` (fake snapshot via injected client/cache).

### Task 6: CLI commands (subagent D, after Tasks 1–4)

**Files:** `packages/cli/src/commands/plan.ts`, `packages/cli/src/commands/review.ts`, register in `index.ts`.

- [x] `devkit plan list [--status s]`, `plan show <id>`, `plan approve <id> [--yes-production]`, `plan reject <id> [--reason]`. Approve prints per-action results; exit 1 on failure.
- [x] `devkit review [--base main] [--fail-on error|warning|info] [--no-model]` prints `renderReviewMarkdown` (or JSON with `--json`). Risk score ≥ 7 counts as error, ≥ 4 warning.
- [x] `devkit propose-feature <issue#> | --file <md> [--apply]`. Without a model: prints "No model configured (set DEVKIT_LLM_API_KEY)" and exits 0. `--apply` creates a pending `create_flag` plan and writes skeleton files on new branch `feature/<flag>` via git.
- [x] Add a `devkit mcp` alias that starts the MCP server (imports `@flagsmith-devkit/mcp` start function) so one install covers it.

### Task 7: GitHub Action (subagent E, after Tasks 1–4)

**Files:** `packages/action/src/main.ts` (modify), `packages/action/src/flag-command.ts`, `packages/action/src/feature-issue.ts`, `packages/action/src/stale-cleanup.ts`, `packages/action/action.yml`, `packages/action/test/flag-command.test.ts`, `.github/workflows/devkit-agent.yml`, rebuild `packages/action/dist`.

- [x] New input `mode`: `check` (default, existing + `reviewChanges` section in the sticky comment) | `flag-command` | `feature-issue` | `stale-cleanup`. Inputs `llm-api-key`, `llm-base-url`, `llm-model`, `use-github-models` (default false).
- [x] `parseFlagCommand(body: string): { verb: "approve" | "reject"; flag: string } | null` and `canApprove(association: string): boolean` exported and unit tested.
- [x] `flag-command`: on `issue_comment`. Checks association + naming rule; creates flag (dev on); replies. On a PR with a model and same-repo head: fetches the risky file via the GitHub contents API (no checkout of PR code), `wrapWithModel`, commits through the contents API. On an issue whose sticky proposal exists: creates flag and opens a draft PR with skeleton files via the git data API.
- [x] `feature-issue`: on `issues: labeled` with the configured label. No model → `core.info` and exit. With model → post proposal comment (sticky marker).
- [x] `stale-cleanup`: on schedule. No model → open/update an issue listing stale flags. With model → for each stale flag (max 3), remove the flag branch with the model and open a PR.
- [x] Example workflow `devkit-agent.yml` with the four jobs, `permissions` (contents, pull-requests, issues write; models read), and a commented `runs-on: self-hosted` + Ollama variant.

### Task 8: VS Code (subagent F, after Tasks 1–4)

**Files:** `packages/vscode/src/agent/mcp.ts`, `agent/plans-tree.ts`, `agent/plan-webview.ts`, `agent/feature-requests.ts`, `extension.ts`, `package.json`, `tsup.config.ts` (bundle mcp server as a second entry `dist/mcp.js`).

- [x] Register `vscode.lm.registerMcpServerDefinitionProvider("flagsmithDevkit.mcp", …)` returning `new vscode.McpStdioServerDefinition("Flagsmith DevKit", process.execPath, [<ext>/dist/mcp.js, "--cwd", ws.root])`; contribute `mcpServerDefinitionProviders`. Guard with `if (vscode.lm?.registerMcpServerDefinitionProvider)` so older VS Code still activates; bump `engines.vscode` to `^1.101.0` and `@types/vscode` accordingly.
- [x] Command `flagsmithDevkit.writeMcpConfig`: writes `.vscode/mcp.json` and `.mcp.json` (Claude Code / Cursor format) pointing at `npx devkit-mcp --cwd <root>` or the bundled path.
- [x] Plans: watcher on `**/.flagsmith-devkit/plans/*.json` → notification "Agent proposed: <title>" with Review / Approve / Reject. Tree view `flagsmithDevkit.plans` ("Pending changes") in the explorer. Webview shows the markdown preview, evidence and Approve/Reject buttons; approve calls core `applyPlan`, with a modal when `planTouchesProtected` is non-empty; refreshes the store after.
- [x] Feature requests: if `github.repo` is configured (or derivable from the git remote), every 5 min use `vscode.authentication.getSession("github", ["repo"], { createIfNone: false })` and `listFeatureRequests`; new issue → notification "Feature request #N: <title>" with "Plan with agent", which opens chat via `workbench.action.chat.open` with query `/mcp.flagsmithDevkit.plan_feature_from_issue` fallback to copying the prompt text `Use the Flagsmith DevKit plan_feature_from_issue prompt for issue #N`. Seen issues stored in `globalState`.

### Task 9: Docs and demo data (controller)

- [x] `examples/demo-app/flags.experiments.results.json` simulated results (one winner at 0.97, one SRM warning).
- [x] Demo metric endpoint script `examples/demo-app/scripts/fake-metrics.mjs` (`{on:{error_rate}, off:{error_rate}}`).
- [x] README "Agent" section: setup in VS Code, other MCP clients, approval flow, model options table, self-hosted runner example.
- [ ] Finish `docs/agent/TESTING.md`.

## Execution waves

1. Controller: Tasks 1 + 2 (stubs fix all interfaces). Commit.
2. Parallel: Task 3 (A), Task 4 (B). Commit.
3. Parallel: Task 5 (C), Task 6 (D), Task 7 (E), Task 8 (F). Task 6 depends on Task 5's `startServer` export: C adds it first. Commit after each lands.
4. Controller: Task 9, whole-branch typecheck/test/build, final review.
