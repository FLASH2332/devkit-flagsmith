# Flagsmith Flag Agent: MCP design

Date: 2026-11-28 · Branch: `agents` · Hackathon: Toggle Wars, Track 2 (deadline Nov 29, 8:00 PM IST)

## Intent

Build the Track 2 "Flagsmith Flag Agent" (see `docs/Flagsmith Flag Agent — Track 2 Plan.pdf`) on top of
the DevKit that already exists. The agent runs the flag lifecycle from planning to cleanup, and a
human approves every change to Flagsmith. People should use it from the place they already work,
with the model they already use.

## Goals

- One MCP server (`packages/mcp`) that exposes DevKit's core as agent tools. It works with any MCP
  client and any model: VS Code agent mode (Copilot with any model), Claude Code, Cursor, Continue.
- No change to Flagsmith happens without a human approving it, and the agent can never approve its
  own change.
- The VS Code extension sets everything up in one install. It registers the MCP server, shows
  pending plans with Approve and Reject buttons, and tells you about new feature requests on GitHub.
- Clear output: every proposal shows what changes, where, and who it affects.

## Non-goals

- In the editor, no model calls of our own: the user's MCP client brings the model.
- In CI, a model is optional. Everything still works without one; the AI-only parts are skipped.
- No public webhook server. GitHub Actions handle events, and the extension can poll GitHub.
- The `@flagsmith` chat participant is not part of this work (see `docs/agent/FOLLOWUPS.md`).

## Anti-goals

- An agent that can toggle production by itself. That fails the track even if it works.
- Logic duplicated outside core. MCP tools are thin wrappers over `@flagsmith-devkit/core`.

## Approaches considered

1. **MCP server with a plan/approve step (picked).** Model-agnostic, reuses core, and fits the
   user's existing agent.
2. **`@flagsmith` chat participant.** Only works in VS Code with Copilot. Kept as a follow-up.
3. **Standalone CLI agent with its own model loop.** Needs a provider key and repeats what coding
   agents already do.

GitHub side: a model is optional and any provider works. When the repo has a model key, the Actions
use it; when it doesn't, they fall back to the rule-based behaviour (or skip the step, for issues).
In the editor, the extension also polls issues labelled `feature` and offers "Plan this flag with
your agent", which opens the agent with the MCP prompt.

## Design

### Approval step (core: `packages/core/src/plans/`)

- A **plan** is a JSON file in `.flagsmith-devkit/plans/<id>.json` (gitignored). Each plan has
  `id`, `title`, `reason`, `createdAt`, `status` (pending | approved | applied | rejected | failed),
  a list of `actions`, a human-readable `preview` (markdown: what changes, which environments, which
  segments or identities are affected, and which code references point at the flag), and `result`/`error`.
- Action types: `create_flag`, `toggle` (flag, env, on/off), `set_value`, `segment_override`
  (flag, env, segment, enabled, value), `delete_flag`, `update_flag` (description, tags, owners).
- `applyPlan(ws, client, id)` runs the actions in order. It stops at the first failure and records
  which actions finished. Only humans call it.
- **The MCP server has no apply tool.** Agents call `propose_*` tools, which write a pending plan and
  return its id and preview. Agents can read `get_plan` / `list_plans` to see whether a plan was
  approved, then go on to the code edits (their client already asks the user before editing files).
- Humans approve with:
  - VS Code: a notification when a plan appears, a "Pending changes" tree, and a preview webview
    with Approve / Reject buttons.
  - CLI: `devkit plan list | show <id> | approve <id> | reject <id>`.
- Production guard: a plan touching an environment listed in `protectedEnvironments` (config,
  default `["production"]`) needs a second confirmation in VS Code (a modal) and `--yes-production` in the CLI.

### MCP server (`packages/mcp`)

stdio transport, `@modelcontextprotocol/sdk`. Bin `devkit-mcp`. Reads the workspace from `--cwd` or
the process cwd, so it uses the same `.flagsmith-devkit.json` and `.env` as the CLI.

Read tools (no approval needed):
| Tool | Feature |
|---|---|
| `list_flags`, `get_flag` (states per env, refs, last change, health) | base |
| `find_references` | base |
| `stale_report` | 2 |
| `env_diff` | base |
| `explain_flag_for_identity` (identity override → segment rule → % bucket → default, plus what would change it) | 5 |
| `risk_scan` (diff against base: sensitive paths, git history of reverts and hotfixes, flag already present?) | 1 |
| `hygiene_report` (naming pattern, description, owner, expiry, from config `conventions`) | 9 |
| `whats_live` (flag states plus audit log plus `git log` since a date, as markdown) | 22 |
| `list_feature_requests` (GitHub issues labelled `feature`; uses `GITHUB_TOKEN` or `gh`) | 8 |
| `incident_suspects` (flags changed recently plus refs near the given files) | 7 |
| `rollout_health` (metric for flag-on vs flag-off from a metric URL, simulated for the demo) | 11 |
| `experiment_readout` (reads the experiments source, simulated by default) | 15 |
| `list_plans`, `get_plan` | gate |

Propose tools (each writes a pending plan): `propose_create_flag`, `propose_toggle`,
`propose_segment_override`, `propose_set_value`, `propose_delete_flag`, `propose_update_flag`,
`propose_kill_switch` (toggle off plus evidence), `propose_experiment_rollout` (3, winner to 100%).

Prompts (multi-step guides the client can start): `plan_feature_from_issue` (8),
`wrap_risky_changes` (1), `cleanup_stale_flags` (2), `fix_hygiene` (9), `flag_ops` (17),
`incident_response` (7), `release_notes` (22), `experiment_ideation` (14),
`ai_config_variants` (16).

Feature 17 (plain-English flag changes) needs no tool of its own: the client's model maps the request
onto the propose tools, and the plan preview is the confirmation step.

### VS Code extension additions

- Register the MCP server with `vscode.lm.registerMcpServerDefinitionProvider` (raise `engines.vscode`
  as needed). Also offer a "Write MCP config for other clients" command that writes
  `.vscode/mcp.json` / `.mcp.json`.
- Plans: a file watcher on `.flagsmith-devkit/plans/`, a notification, a tree view, and a webview with
  Approve/Reject that calls core `applyPlan`.
- Feature requests: poll GitHub issues labelled `feature` (VS Code GitHub auth session) every few
  minutes. A notification "Plan a flag for #12" copies or opens the `plan_feature_from_issue` prompt
  in chat.

### GitHub Actions (model optional)

**Model config.** Any provider with an OpenAI-compatible chat completions API (OpenAI, OpenRouter,
Groq, Anthropic's compatible endpoint, GitHub Models, Ollama, and so on). Set through repo
secrets/vars: `DEVKIT_LLM_API_KEY`, `DEVKIT_LLM_BASE_URL`, `DEVKIT_LLM_MODEL`.

Where the model can run:
- **Cloud provider key** in repo secrets: the usual setup, works on GitHub-hosted runners.
- **GitHub Models**: the Action input `use-github-models: true` plus `permissions: models: read`
  uses the job's own `GITHUB_TOKEN` against `https://models.github.ai/inference`. No extra key, free
  with rate limits. Off unless the user opts in, so "no key means no model" still holds by default.
- **Ollama or another local model**: GitHub-hosted runners can't reach a laptop's `localhost`. Use a
  self-hosted runner (`runs-on: self-hosted`) on the machine or network that serves the model, and
  point `DEVKIT_LLM_BASE_URL` at it (for example `http://localhost:11434/v1`). The README gets a
  self-hosted runner example. Pulling a small model inside a GitHub-hosted job also works, but it's
  slow and weak, so it's documented as a demo option only.
- **No CI at all**: the local CLI commands below run the same logic on the developer's machine. The client lives in core
(`packages/core/src/llm/`), is a plain `fetch`, and returns `null` when no key is set, so every caller
has a no-model path. The model's reply is asked for as JSON and validated with zod. A bad or failed
reply falls back to the rule-based result, so a model problem never breaks the check.

**PR opened or updated (feature 1, plus hygiene 9).**
- The rule-based `risk_scan` and hygiene checks always run.
- With a model: the rule findings, the diff (trimmed to a size limit) and the existing flag list go to
  the model. It confirms or drops each finding, adds risky changes the rules missed, explains why,
  and suggests a flag name, reusing an existing flag when one fits. Findings show whether they came
  from the rules, the model, or both.
- Without a model: the rule findings are posted on their own.
- Both cases update one sticky comment and end with `/flag approve <name>` instructions.

**`/flag approve <name>` comment on a PR.**
- Acts only if the commenter has write access (owner, member or collaborator). The name must match
  the naming rule. Never checks out or runs code from the PR.
- Creates the flag: on in development, off everywhere else. Replies with the result.
- With a model: also asks the model to wrap the risky code in the flag and pushes that commit to the
  PR branch (only for branches in the same repo; never for forks).
- Without a model: the reply says to wrap it from the editor (MCP `wrap_risky_changes` prompt).
- `/flag reject <name>` marks the suggestion as dismissed in the sticky comment.

**Issue labelled `feature` (feature 8).**
- With a model: the model reads the issue and the repo's flag conventions and posts a comment with a
  flag name, a rollout plan (dev → staging → % in production) and a code skeleton.
  `/flag approve <name>` on the issue (same write-access check) creates the flag (on in development
  only) and opens a draft PR with the skeleton, linked to the issue.
- Without a model: the workflow does nothing. The editor notification still offers to plan it with
  the user's own agent.

**Local CLI equivalents.** The Actions and these commands call the same core functions and read
the same `DEVKIT_LLM_*` settings (from `.env` too), so local Ollama works without any CI:
- `devkit review [--base main]`: risk and hygiene review of the current branch's diff, with the
  model if configured. `--fail-on` lets it run as a git pre-push hook.
- `devkit propose-feature <issue#|--file issue.md>`: flag name, rollout plan and skeleton for a
  feature request. `--apply` writes a pending plan (create flag) and the skeleton on a new branch;
  the flag is only created once the plan is approved.

**Scheduled stale cleanup (feature 2).** A weekly workflow runs the stale report. With a model it
opens a cleanup PR that keeps the winning branch; without one it opens an issue listing the
candidates.

### Experiments (built last)

The experiments source sits behind an interface. It ships with a simulated provider
(`flags.experiments.results.json`), and the real Flagsmith API can be swapped in if it turns out to
be reachable.

## Build order

1. Plans in core + MCP server (read tools, propose tools) + CLI `devkit plan` + VS Code registration and approval UI.
2. Features 17, 5, 2.
3. Features 8, 1, 9.
4. Features 7, 11, 22.
5. Features 15, 3, 14, 16 (simulated data).

Every feature adds what needs checking to `docs/agent/TESTING.md`. Testing happens at the end.

## Left to the builder

The MCP SDK version, the zod schemas for tool inputs, the exact preview wording, and how segment
rules are evaluated for `explain_flag_for_identity` (reuse core rollout logic where possible).
