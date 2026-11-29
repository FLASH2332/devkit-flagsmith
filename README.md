# 🚩 Flagsmith DevKit

**Flag lifecycle tooling for self-hosted [Flagsmith](https://flagsmith.com), in your editor, terminal and CI.**

Flags live in a dashboard, but code lives in the editor. That gap causes real bugs. A mistyped key fails silently and falls back to the default. A flag gets tested in staging and never turned on in production. Dead flags pile up in the code. Two experiments quietly touch the same page.

DevKit is one shared core with three surfaces:

| Surface | Package | What you get |
|---|---|---|
| **CLI** | [`packages/cli`](packages/cli) | `devkit health`, `stale`, `diff`, `refs`, `codegen`, `check`, `local`, `toggle`, `watch`… |
| **VS Code** | [`packages/vscode`](packages/vscode) | Hover state per environment, CodeLens, squiggles with quick fixes, autocomplete, env switcher, local-override indicator, overlap matrix |
| **GitHub Action** | [`packages/action`](packages/action) | Runs every check on each PR, adds inline annotations, posts a sticky comment, passes or fails |
| **Flag Agent (MCP)** | [`packages/mcp`](packages/mcp) | Gives any AI agent (Copilot, Claude Code, Cursor, any model) tools across the whole flag lifecycle. The agent proposes changes and a human approves them. [More below](#-flag-agent) |

They all use [`packages/core`](packages/core): one Flagsmith Admin API client, one scanner, one config.

---

## Easy setup

Set up the DevKit repo and the local demo (Docker Desktop running; keeps existing data):

```powershell
node scripts/setup.mjs
```

Build and install the VS Code extension:

```powershell
corepack pnpm --filter flagsmith-devkit build; corepack pnpm --filter flagsmith-devkit package
```

```powershell
code --install-extension packages/vscode/flagsmith-devkit-0.1.0.vsix --force
```

Then open your project in VS Code, click the **Flagsmith DevKit** icon in the left bar and press
**Set up this project** (or run `node <DevKit>/packages/cli/dist/index.js init` in it). Setup shows
what it will change and asks first: config, `.gitignore`, `.env`, an optional `devkit` script
(npm, yarn, pnpm or bun) and the flags your code uses that Flagsmith lacks. Every other command is
in the same sidebar and in the command palette. The extension's terminal commands need `node` on PATH.

- Flag keys declared in enums or constant objects (`Feature.DOCUMENTS_REPLACE_FILE`) are resolved
  to their string value.
- **Set up GitHub workflow** previews a workflow that uses this repo's action and can push it after
  GitHub sign-in (`devkit workflow` only writes the file).
- `devkit reset` removes DevKit from a project after showing what it will change.

## Quick start (about 3 minutes)

You need **Node 20+**, **pnpm** and **Docker**.

```bash
pnpm install
pnpm bootstrap           # starts self-hosted Flagsmith (http://localhost:8000) and seeds it:
                         # demo org, project, dev/staging/prod, 8 flags, a 25% rollout; writes FLAGSMITH_ADMIN_KEY to .env

cd examples/demo-app
pnpm devkit health       # per-flag health dashboard
pnpm devkit check        # everything CI would run
```

```
┌───────────────────────┬──────┬─────────────────────────┬─────────────┬───────────────────┐
│ Flag                  │ Age  │ Envs on                 │ Code refs   │ Status            │
│ old_pricing           │ 287d │ none                    │ 0           │ ● dead            │
│ new_checkout          │ 142d │ development, staging    │ 1 in 1 file │ ● stale candidate │
│ dark_mode             │ 8d   │ all                     │ 1 in 1 file │ ● active          │
└───────────────────────┴──────┴─────────────────────────┴─────────────┴───────────────────┘
```

**VS Code:** open this repo and press **F5** ("Run DevKit extension on demo-app"). Or build and install the extension:

```bash
pnpm --filter flagsmith-devkit build
cd packages/vscode && pnpm package   # produces a .vsix
```

Dashboard login for the local instance: see [`infra/flagsmith/seed/seed-data.ts`](infra/flagsmith/seed/seed-data.ts).

---

## Features

| # | Feature | CLI | VS Code | CI |
|---|---|:-:|:-:|:-:|
| 1a | **Type-safe codegen**: TS/Python constants; stale flags marked `@deprecated` | `codegen` | regenerate command | `codegen --check` |
| 1b | **Experiment bundles**: `EXPERIMENTS` + typed `experimentFlags()` helper, `exp:<name>` tags in Flagsmith, guard against editing running experiments | `experiments [sync]` | | `check --base` |
| 2 | **Code references** on any git host, including `FLAGS.X` aliases | `refs` | tree view, find usages | |
| 3 | **Stale detection**: missing keys, unused flags, fully rolled-out flags | `stale` | squiggles and hints | ✓ |
| 4 | **Hover and toggle** | `toggle` | hover table | |
| 5 | **Unknown-key quick fix**: "did you mean…", or create the flag and regenerate types | `create` | quick fix | ✓ |
| 6 | **Environment diff** | `diff` | | ✓ |
| 7 | **PR check**: comment, annotations, pass/fail | | | Action |
| 8 | **Flag dependencies** (`flags.deps.yaml`) + `isEnabledWithDeps()` | `check` | warnings, tree | ✓ |
| 9 | **CodeLens**: state and rollout % per environment, last change, owner, expiry | | ✓ | |
| 10 | **Environment switcher** | | status bar | |
| 11 | **Expiry & ownership**: `// @flag-owner @alice @expires 2026-12-31` above a flag check | `health`, `check` | error/warning squiggles, hover, CodeLens | ✓ |
| 12 | **Flag search palette** | `list` | `Ctrl+Alt+F` | |
| 14 | **Experiment collision guard**: shared files, components and routes; mutually exclusive `layer`s; combination preview of what users actually see | `collisions [--combos]` | webview | ✓ |
| N1 | **Flag health dashboard** | `health` | tree colours | |
| N2 | **Local overrides** (`.flagsmith-local.json`, gitignored) + SDK wrapper | `local set/unset` | status bar, hover | |
| N3 | **Kill switch & suggestions**: auto-disable on a sustained metric breach, or just suggest turning flags off / back on (hysteresis, current-state aware) | `watch [--mode suggest] [--once]`, `suggest` | | `watch --once` |
| T | **Test generation**: a test file per flag / experiment covering every on/off combination users can get (impossible ones skipped via deps & layers), a todo per code path | `testgen [--check]` | command, hover link | `testgen --check` |
| X | **Create experiment**: guided flow with collision preview and layer suggestion; writes YAML (comments kept), creates flags + tags, regenerates types | `experiments create` | view button, hover link | |

### CLI reference

```
devkit health                      per-flag age, envs, refs, verdict
devkit check [--fail-on warning] [--base origin/main]   all checks (what CI runs)
devkit stale                       missing / unused / stale flags
devkit diff [staging production]   flags that differ between environments
devkit refs [key]                  code references
devkit codegen [--check]           write typed constants
devkit collisions [--combos]       experiment overlap matrix + flag combinations per env
devkit experiments [sync]          experiment bundles; sync tags + missing flags to Flagsmith
devkit experiments create [name]   new experiment (prompts; --flags --owner --layer --yes)
devkit testgen [key] [-x exp]      tests for every flag combination (--check for CI, --force)
devkit local set <key> <value>     force a value locally   (also: unset [key], list)
devkit list | create <key> | toggle <key> -e <env> [--on|--off] [--yes] | delete <key>
devkit watch --flag k --env prod --url <metric-url> --off-above 5 [--on-below 1] [--mode suggest] [--once]
devkit suggest                     one pass over watch.rules: turn ON / turn OFF / keep (never changes Flagsmith)
devkit plan list|show|approve|reject   review agent proposals (approve [--yes-production])
devkit review [--base main]        risk review of local changes (--fail-on, --no-model)
devkit propose-feature <issue#>    flag + rollout + skeleton for a feature request (--file, --apply)
devkit mcp                         start the Flag Agent MCP server (stdio)
Global: -C <dir>, --refresh, --json
```

### GitHub Action

```yaml
- uses: FLASH2332/devkit-flagsmith/packages/action@main
  with:
    working-directory: .
    flagsmith-api-url: https://flags.example.com/api/v1
    flagsmith-admin-key: ${{ secrets.FLAGSMITH_ADMIN_KEY }}
    fail-on: error            # error | warning | info
```

[`devkit-demo.yml`](.github/workflows/devkit-demo.yml) starts a throwaway Flagsmith inside the job, seeds it, and runs the action on the demo app.

### Local overrides at runtime

```ts
import { initFlags } from "@flagsmith-devkit/sdk";
const flags = await initFlags({ environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY! });
flags.isFeatureEnabled("dark_mode"); // .flagsmith-local.json → Flagsmith → default
```

Local overrides are ignored when `NODE_ENV=production`.

---

## 🤖 Flag Agent

An AI agent that covers the whole flag lifecycle, from a feature request to cleaning up the flag. **A human approves every change.** It doesn't come with its own model: it plugs into the agent you already use, with whatever model you pick.

```
you: "roll new_checkout out to the beta segment in staging"
agent → propose_segment_override  →  Plan 20261128-143012-a1f3 is waiting for approval.
VS Code: 🔔 "Agent proposed: new_checkout on for beta in staging"  [Review] [Approve] [Reject]
you click Approve → DevKit applies it through the Flagsmith Admin API → the agent sees status "applied"
```

### How approval works

- Agents only get **read tools** and **`propose_*` tools**. A propose tool saves a pending plan in `.flagsmith-devkit/plans/` with a preview: what changes, in which environments, who it affects, and which code uses the flag.
- **The MCP server has no apply tool.** Only a person applies a plan, from VS Code (*Pending changes* view, Approve button) or from an interactive terminal (`devkit plan approve <id>` shows the change and asks you to confirm; it refuses to run without a terminal, so an agent can't approve its own plan).
- Plans that touch a `protectedEnvironments` entry (default `production`) ask for a second confirmation (`--yes-production` in the CLI).

### Set it up

| Where | How |
|---|---|
| **VS Code** (Copilot agent mode, any model) | Install the DevKit extension. It registers the MCP server automatically. |
| **Claude Code / Cursor / other MCP clients** | Run `Flagsmith: Write MCP config` in VS Code, or add the server yourself: `{"mcpServers":{"flagsmith-devkit":{"command":"npx","args":["devkit-mcp","--cwd","."]}}}` |
| **Terminal** | `devkit mcp` starts the server on stdio |

### Features

| # | Feature | Agent tool / prompt | Also in |
|---|---|---|---|
| 17 | Change flags in plain English ("turn on dark_mode for beta in staging") | `propose_toggle`, `propose_segment_override`, `propose_set_value`; prompt `flag_ops` | |
| 5 | "Why does user_42 get this flag?" (identity override → segment → % bucket → default) | `explain_flag_for_identity` | |
| 2 | Stale flag cleanup | `stale_report`, `propose_delete_flag`; prompt `cleanup_stale_flags` | weekly Action |
| 8 | Feature request → flagged rollout | `list_feature_requests`; prompt `plan_feature_from_issue` | VS Code notification, Action, `devkit propose-feature` |
| 1 | Risky change → wrap it in a flag | `risk_scan`; prompt `wrap_risky_changes` | PR comment, `/flag approve`, `devkit review` |
| 9 | Flag hygiene (naming, description, owner, age) | `hygiene_report`; prompt `fix_hygiene` | PR comment |
| 7 | Incident kill switch | `incident_suspects`, `propose_kill_switch`; prompt `incident_response` | |
| 11 | Rollout impact (error rate with the flag on vs off) | `rollout_health` | `devkit watch` |
| 22 | "What's live" release notes | `whats_live`; prompt `release_notes` | |
| 15 / 3 | Experiment readout → roll out the winner | `experiment_readout`, `propose_experiment_rollout` | |
| 14 / 16 | Experiment ideas, AI config variants | prompts `experiment_ideation`, `ai_config_variants` | |

Experiment results come from `flags.experiments.results.json`, which holds simulated data for the demo. Rollout health reads any metrics URL. `node examples/demo-app/scripts/fake-metrics.mjs` serves fake metrics for the demo.

### On GitHub: a model is optional, from any provider

| Event | Without a model | With a model |
|---|---|---|
| PR opened | Rule-based risk and hygiene comment | The model confirms, drops or adds findings and suggests flag names |
| `/flag approve <name>` (write access only) | Creates the flag (on in development only) | Also wraps the risky code and pushes a commit (same-repo branches only) |
| Issue labelled `feature` | Nothing (the editor still offers to plan it) | Proposal comment; `/flag approve` creates the flag and opens a draft PR |
| Weekly | Issue listing stale flags | Cleanup PR per stale flag |

Where the model can run:

| Option | Setup |
|---|---|
| Cloud provider | Repo secret `DEVKIT_LLM_API_KEY`, plus vars `DEVKIT_LLM_BASE_URL` / `DEVKIT_LLM_MODEL`. Any OpenAI-compatible API works (OpenAI, OpenRouter, Groq, Anthropic's compatible endpoint). |
| GitHub Models (no extra key) | Action input `use-github-models: true` and `permissions: models: read` |
| Ollama / private model | `runs-on: self-hosted` on a machine that can reach the model, with `DEVKIT_LLM_BASE_URL=http://localhost:11434/v1` |
| No CI | `devkit review` and `devkit propose-feature` run the same logic locally and read the same variables from `.env` |

See [`.github/workflows/devkit-agent.yml`](.github/workflows/devkit-agent.yml) for the full workflow.

---

## Configuration

| File | Purpose |
|---|---|
| `.flagsmith-devkit.json` | `projectId`, `environments`, scan globs and extra call names, codegen targets, `stale.maxAgeDays`, `expiry.warnDays`, `ownership.required` |
| `flags.deps.yaml` | `rules: [{ child, requires }]` |
| `flags.experiments.yaml` | `experiments: [{ name, flags, owner, status, paths }]` |
| `.flagsmith-local.json` | local overrides (gitignored) |
| `.env` | `FLAGSMITH_API_URL`, `FLAGSMITH_ADMIN_KEY` (organisation API key); optional `DEVKIT_LLM_API_KEY`, `DEVKIT_LLM_BASE_URL`, `DEVKIT_LLM_MODEL`, `GITHUB_TOKEN` |
| `.flagsmith-devkit.json` (agent) | `protectedEnvironments`, `conventions` (namePattern, requireDescription, requireOwner, maxAgeDays), `risk.sensitivePaths`, `github.repo` / `featureLabel`, `experimentResults.file` |
| `.flagsmith-devkit/plans/` | pending and applied agent plans (gitignored) |

See [`examples/demo-app`](examples/demo-app) for a working setup.

## How DevKit uses Flagsmith

DevKit talks to the **Admin API** (`Authorization: Api-Key <org key>`):
- `GET /projects/{id}/features/` gives flags, descriptions, owners and `created_date`.
- `GET /environments/?project={id}` and `GET /environments/{key}/featurestates/` give per-environment state, values and segment overrides.
- `POST /projects/{id}/features/` creates a flag, `PATCH /environments/{key}/featurestates/{id}/` toggles one, and `DELETE /projects/{id}/features/{id}/` deletes one.

- The Flag Agent also uses `/features/feature-segments/` and `/features/featurestates/` (segment overrides), `/environments/{key}/identities/` and their traits and overrides (to explain who gets a flag), `GET /projects/{id}/segments/`, and `PATCH /projects/{id}/features/{id}/` (descriptions). Writes happen only when a person applies a plan.

The SDK wrapper reads the public **Flags API** (`GET /flags/`, `X-Environment-Key`).

## Repository layout

```
packages/core     API client · config · scanner · cache · analysis · codegen · local overrides
packages/cli      devkit binary (one file per command)
packages/vscode   extension: providers/ (hover, codelens, diagnostics, quick fix, completion), ui/, commands/
packages/action   GitHub Action (bundled dist/main.js is committed): check, flag-command, feature-issue, stale-cleanup
packages/mcp      Flag Agent MCP server (read tools, propose tools, prompts)
packages/sdk      runtime flag reader with local overrides
infra/flagsmith   docker-compose + seed script
examples/demo-app sample app used in the demo
docs/             PLAN.md · RESEARCH.md
```

## Development

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter flagsmith-devkit test:e2e "C:/path/to/Code.exe"   # extension end-to-end test in a real VS Code
```

Changes are tracked in [CHANGELOG.md](CHANGELOG.md). Ideas borrowed from LaunchDarkly, ConfigCat, PostHog and DevCycle tooling are documented in [docs/RESEARCH.md](docs/RESEARCH.md).

---

Built for **WeMakeDevs Toggle Wars**: Track 3 (Build on Open Source Flagsmith) and Track 2 (AI Agents and Feature Flags). Built with [Claude](https://claude.com/claude-code).
