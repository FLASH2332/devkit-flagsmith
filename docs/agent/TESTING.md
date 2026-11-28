# Agent test list

Things to check in the end-of-build test session. Add to this as features land.

## Setup
- [ ] `pnpm bootstrap` brings up self-hosted Flagsmith and seeds it

## Plans and approval (core)
- [ ] A plan applied against live self-hosted Flagsmith toggles the flag (check the dashboard)
- [ ] `segment_override` action creates a feature-segment + override on self-hosted (endpoint shapes `/features/feature-segments/`, `/features/featurestates/` unverified live)
- [ ] `create_flag` with `enableIn: ["development"]` ends up on in development only
- [ ] Identity lookup `/environments/{key}/identities/?q=` and traits endpoint work on self-hosted

## Read-side agent analysis
- [ ] `explainFlagForIdentity` against live self-hosted Flagsmith: an identity with a trait matching a segment override reports `segment`, one with an identity override reports `identity_override`
- [ ] PERCENTAGE_SPLIT bucketing (md5 of `segmentId,identityKey`, `% 9999 / 9998 * 100`, `<=` threshold) matches what the Flagsmith engine returns for the same identity; if it disagrees, the step text already says "percentage bucket (approximate)"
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
