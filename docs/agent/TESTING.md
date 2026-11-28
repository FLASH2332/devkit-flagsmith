# Agent test list

Things to check in the end-of-build test session. Add to this as features land.

## Live results (Nov 28, self-hosted Flagsmith 2.295.2, branch `agents-test`)

Passed, driven through the bundled MCP server and applied with the same core call VS Code uses:
- Read tools: `list_flags`, `get_flag`, `find_references`, `stale_report`, `env_diff`, `hygiene_report`, `whats_live`, `experiment_readout`, `risk_scan`, `incident_suspects`, `rollout_health` (fake metrics endpoint), `explain_flag_for_identity` for a segment match, an identity override and the default.
- Propose then apply, read back from Flagsmith: create, toggle, set value, segment override (new and update), update description, kill switch, delete. Production plans were refused without confirmation.
- Segment override values (string, number, boolean) reach the SDK endpoint with the right type.
- CLI: `plan approve` refuses without a terminal, `plan reject`, `review --no-model` flags `src/payments/charge.ts`, `propose-feature` without a model, `check`, `testgen --check`, `suggest`.

Bugs found live and fixed on `agents`:
- Segment override values were rejected (400): they must be sent as a typed object.
- Updating a segment override failed (500) without `feature`, `environment` and `feature_segment` in the body.
- "Why this flag?" ignored traits (the admin API returns typed value fields), so segment matches were missed.
- "Why this flag?" bucketed percentage rollouts with the wrong key.

Not tested yet: everything in VS Code, `devkit plan approve` in an interactive terminal, any run with a model, GitHub Actions and GitHub feature requests.

## Setup
- [x] `pnpm bootstrap` brings up self-hosted Flagsmith and seeds it

## Plans and approval (core)
- [x] A plan applied against live self-hosted Flagsmith toggles the flag (check the dashboard)
- [x] `segment_override` action creates a feature-segment + override on self-hosted (endpoint shapes `/features/feature-segments/`, `/features/featurestates/` unverified live)
- [x] `create_flag` with `enableIn: ["development"]` ends up on in development only
- [x] Identity lookup `/environments/{key}/identities/?q=` and traits endpoint work on self-hosted

## Read-side agent analysis
- [x] `explainFlagForIdentity` against live self-hosted Flagsmith: an identity with a trait matching a segment override reports `segment`, one with an identity override reports `identity_override`
- [x] PERCENTAGE_SPLIT bucketing matches the live engine (40 of 40 identities on the seeded 25% rollout), hashing `<environment key>_<identifier>`
- [ ] `whatsLive` lists the flags that are on per environment and, run inside this repo, includes git commits that mention a flag key
- [ ] `rolloutHealth` against a real metric endpoint returning `{on:{error_rate},off:{error_rate}}`
- [ ] `listFeatureRequests` against a real GitHub repo with a `feature` label (with and without a token)
- [ ] `readExperimentResults` reads `flags.experiments.results.json`; a winner appears at 95% only without an SRM warning

## Risk review and feature proposals
- [ ] `reviewChanges` on a branch touching `src/payments/**` without a model: a rules-only finding, "Model: not configured", a suggested flag name
- [ ] Same branch with `DEVKIT_LLM_API_KEY` set: findings show rules/model/both badges, "Model: used"; a bogus key shows "Model: failed (...)" and the rule findings remain
- [ ] A file with a recent `revert`/`hotfix` commit (last 90 days) scores higher; riskScan does not throw outside a git repo
- [ ] Suggested names are snake_case, match `conventions.namePattern` and never collide with an existing flag (`_v2` suffix)
- [ ] `renderReviewMarkdown(..., { approveHint: true })` shows `Reply /flag approve <name> to create it`
- [ ] `proposeFeature` on a real issue returns a normalized flag name, rollout steps and a skeleton; `null` when the model is down
- [ ] `wrapWithModel` and `removeFlagWithModel` return full-file content that compiles; `null` if the model leaves/introduces the flag name wrongly

## GitHub Action agent modes
- [ ] `check` on a real PR: one sticky comment with the flag report plus "Flag risk review" (`Model: not configured` without a key), `/flag approve <name>` hints, and a hidden `<!-- devkit-data:... -->` block; a second push updates the same comment
- [ ] `check` with a model: findings show `[rules]`, `[model]` or `[rules+model]`; a shallow checkout (no `fetch-depth: 0`) shows the "Diff unavailable" note instead of failing
- [ ] `/flag approve <name>` from a non-collaborator gets the "only owners, members and collaborators" reply and creates nothing
- [ ] `/flag approve Bad-Name` is refused with the naming rule; `/flag approve <existing>` says it reuses the flag
- [ ] `/flag approve <name>` on a PR without a model: flag created on in `dev*` environments only, off elsewhere (check the dashboard); reply points to the MCP `wrap_risky_changes` prompt
- [ ] `/flag approve <name>` on a same-repo PR with a model: a `feat(flags): wrap <file> behind <flag>` commit lands on the PR branch and the reply links it
- [ ] Fork PR safety: `/flag approve` on a PR from a fork creates the flag but pushes nothing and says so; no PR code is checked out in `flag-command`
- [ ] `/flag reject <name>` on a PR: the sticky comment says "Dismissed by @user" and the dismissal survives the next push
- [ ] `feature-issue`: labelling an issue `feature` without a model does nothing (log line only); with a model posts one proposal comment (`<!-- devkit-feature-proposal -->`); relabelling updates it
- [ ] `/flag approve <name>` on that issue: flag created, branch `feature/<name>` from the default branch, draft PR "Feature: <title> (behind <name>)" with `Closes #<n>`, the rollout plan and the skeleton files; skeleton paths with `..` or under `.github/` are skipped
- [ ] `stale-cleanup` without a model: opens (then updates, not duplicates) the "Stale feature flags" issue with a table
- [ ] `stale-cleanup` with a model: at most 3 PRs "Remove stale flag <flag>" on `chore/remove-flag-<flag>`, keeping the on/off branch; flags with mixed states or segment overrides are listed as skipped in the job summary; a rerun with the branch present doesn't open duplicates
- [ ] GitHub Models: `use-github-models: true` + `permissions: models: read` and no key works with the job token (`openai/gpt-4o-mini`)
- [ ] Self-hosted runner + Ollama (`llm-base-url: http://localhost:11434/v1`) runs the review and `/flag approve` wrap end to end

## MCP server
- [ ] `pnpm --filter @flagsmith-devkit/mcp build`, then `node packages/mcp/dist/cli.js --cwd examples/demo-app` waits on stdin, logs `MCP server ready` to stderr only, and answers an `initialize` line on stdout
- [ ] VS Code agent mode: the server shows up, lists 15 read tools and 8 `propose_*` tools (no apply/approve tool) and the 9 prompts; read tools run without a confirmation dialog
- [ ] Claude Code: `.mcp.json` with `{"mcpServers":{"flagsmith-devkit":{"command":"node","args":["packages/mcp/dist/cli.js","--cwd","examples/demo-app"]}}}`; `/mcp` shows it connected and the prompts appear as `/mcp__flagsmith-devkit__*` commands
- [ ] `list_flags` / `get_flag new_checkout` against the seeded instance: tables with per-env state, rollout %, segments, `file:line` refs and a health verdict
- [ ] Propose → approve: ask the agent to turn a flag on in staging; it calls `propose_toggle` and replies `Plan <id> is waiting for approval.` with the preview; the flag is unchanged in the dashboard until `devkit plan approve <id>` (or VS Code Approve); `get_plan` then shows `applied` and the agent only reports success after that
- [ ] Bad input: unknown flag gets a "Did you mean" error, unknown environment lists the real ones, `propose_create_flag` with `Bad-Name` cites the naming convention; no plan file is written
- [ ] `propose_experiment_rollout checkout_button_test` creates a toggle + set_value(`green`) plan with the readout as evidence; `checkout_pricing_test` (SRM) is refused with the readout
- [ ] Prompts: `incident_response` with files leads to `incident_suspects` → `propose_kill_switch` with evidence; `release_notes` proposes nothing

## CLI agent commands
- [ ] `devkit plan list` / `plan show <id>` after an agent proposal: table with id, status, title, created, source; `show` prints reason, preview, evidence
- [ ] `devkit plan approve <id>` in your own terminal (it shows the plan and asks y/N) against live Flagsmith: per-action `✓` lines, plan becomes `applied`, the dashboard shows the change; a failing action prints `✗`, the plan is `failed` and the exit code is 1
- [ ] A plan touching a protected environment (e.g. production): `plan approve <id>` names the environments and exits 1 with nothing changed; `--yes-production` applies it
- [ ] `devkit plan reject <id> --reason "..."` marks it `rejected`; approving it afterwards is refused
- [ ] `devkit propose-feature <issue#>` with Ollama (`DEVKIT_LLM_BASE_URL=http://localhost:11434/v1`, `DEVKIT_LLM_MODEL=...`, `DEVKIT_LLM_API_KEY=ollama`, plus `GITHUB_TOKEN` for private repos) prints the proposal; without a model it prints `No model configured (set DEVKIT_LLM_API_KEY)` and exits 0
- [ ] `devkit propose-feature --file request.md --apply` on a clean tree: new branch `feature/<flag>`, skeleton files written (none outside the repo, none under `.github/`, existing files untouched) and a pending `create_flag` plan (enabled only in `dev*` envs) with `devkit plan approve <id>` printed; on a dirty tree it refuses
- [ ] `devkit review --base main` as a git pre-push hook (`devkit review --no-model --fail-on error`): exits 1 on a payment/auth change without a flag, 0 otherwise; `--json` prints the raw result
- [ ] `devkit mcp -C examples/demo-app` in Claude Code (`.mcp.json` command `devkit`, args `["mcp","-C","examples/demo-app"]`): connects, nothing but JSON-RPC on stdout

## VS Code agent UI
- [ ] `pnpm --filter flagsmith-devkit build` produces `dist/extension.js` and `dist/mcp.js`; `node packages/vscode/dist/mcp.js --cwd examples/demo-app` answers an `initialize` line on stdout
- [ ] Copilot agent mode (VS Code ≥ 1.101, no `mcp.json`): "Flagsmith DevKit" appears under MCP servers and the tools picker lists its read and `propose_*` tools; the server starts with the workspace root (Output → MCP: Flagsmith DevKit)
- [ ] Ask the agent to turn a flag on in staging: `Agent proposed: …` notification appears; Pending changes shows it with a badge of 1; the dashboard is unchanged
- [ ] Review: the panel shows title, reason, source, proposed time, the rendered preview (bold, `code`, nested bullets) and evidence; HTML in the reason or evidence shows as text
- [ ] Approve & apply: progress notification, `✓` per action, plan `applied` in the tree and panel, flag changed in the dashboard and in hovers/CodeLens; the agent's `get_plan` sees `applied`
- [ ] A plan touching production: banner in the panel, then a modal `This changes production — apply anyway?`; Cancel leaves it pending with the buttons enabled, Apply applies it
- [ ] Reject (panel, notification, or inline ✕ in the tree): plan `rejected`, nothing changes in Flagsmith; approving it afterwards says it's already rejected
- [ ] A failing action (e.g. flag deleted in the dashboard first): `✗` with the error, plan `failed`, error banner in the panel
- [ ] Flagsmith API down or no admin key: the extension still activates; Pending changes and the MCP registration don't throw (check the "Flagsmith DevKit Agent" output)
- [ ] `Flagsmith: Write MCP config for other agents` → Claude Code / Cursor: `.mcp.json` gets `flagsmith-devkit` next to existing servers; Claude Code `/mcp` shows it connected. Picking VS Code also writes `.vscode/mcp.json` (`servers`, `type: stdio`); an invalid existing file is reported, not overwritten
- [ ] Feature requests: signed in to GitHub in VS Code (Accounts menu), label an issue `feature` → within 5 min (or `Flagsmith: Check GitHub feature requests`) `Feature request #N: …`; "Plan with agent" opens agent chat with the prompt; "Open issue" opens the browser; restarting VS Code doesn't repeat it; first run on a repo only notifies issues from the last 24h
- [ ] Feature requests without sign-in: public repo works unauthenticated; private repo fails quietly (logged, backs off) unless run by hand
