<div align="center">

# Flagsmith DevKit

**Feature-flag lifecycle tooling for self-hosted [Flagsmith](https://flagsmith.com), in your editor, terminal, CI and AI agent.**

[![CI](https://github.com/FLASH2332/devkit-flagsmith/actions/workflows/ci.yml/badge.svg)](https://github.com/FLASH2332/devkit-flagsmith/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)
![Toggle Wars: Track 2 + 3](https://img.shields.io/badge/Toggle%20Wars-Track%202%20%2B%203-7c3aed)

[**Demo video**](#demo-video) · [**Quick start**](#quick-start) · [**Flag Agent**](#flag-agent) · [**Architecture**](#architecture)

<!-- TODO(media): hero.gif. Hover on a flag in VS Code → squiggle on a mistyped key → quick fix creates the flag. 8–12 s loop. -->
<img src="docs/media/hero.gif" alt="DevKit in VS Code: hover shows flag state per environment, a mistyped key is underlined, and a quick fix creates the flag" width="900">

</div>

---

## Demo video

<!-- TODO(media): replace VIDEO_ID with the YouTube video ID, and save the thumbnail as docs/media/video-thumbnail.png -->
[![Watch the DevKit demo](docs/media/video-thumbnail.png)](https://www.youtube.com/watch?v=VIDEO_ID)

> TODO: video length · one line on what it shows

---

## The problem

Flags live in a dashboard. Code lives in the editor. That gap causes real bugs:

- **A mistyped key fails silently.** `isFeatureEnabled("new_chekout")` just returns the default, and nobody notices.
- **A flag gets tested in staging and never turned on in production.**
- **Dead flags pile up.** Flags that are fully rolled out, or no longer referenced anywhere, stay in the code for months.
- **Experiments collide.** Two experiments quietly change the same page, and the results mean nothing.

## What DevKit does

One shared core, four surfaces. Every check runs the same way wherever you are:

| Surface | Package | What you get |
|---|---|---|
| **VS Code** | [`packages/vscode`](packages/vscode) | Flag state per environment on hover, CodeLens, squiggles with quick fixes, autocomplete, environment switcher, overlap matrix |
| **CLI** | [`packages/cli`](packages/cli) | `devkit health`, `stale`, `diff`, `refs`, `codegen`, `check`, `local`, `toggle`, `watch`… |
| **GitHub Action** | [`packages/action`](packages/action) | Runs every check on each PR, adds inline annotations, posts a sticky comment, passes or fails the build |
| **Flag Agent (MCP)** | [`packages/mcp`](packages/mcp) | Gives any AI agent (Copilot, Claude Code, Cursor, any model) tools for the whole flag lifecycle. **The agent proposes, a human approves.** |

All of them use [`packages/core`](packages/core): one Flagsmith Admin API client, one code scanner, one config.

## How it fits Toggle Wars

### Track 3: Build on Open Source Flagsmith
- Runs against **self-hosted, open-source Flagsmith**. [`infra/flagsmith`](infra/flagsmith) ships a docker-compose setup and a seed script, so the whole demo runs locally with one command.
- Built on Flagsmith's **Admin API** (flags, environments, feature states, segments, identities) and its public **Flags API** (endpoints listed under [Reference](#reference)).
- Closes the gap between the Flagsmith dashboard and the code: flag state in the editor, flag checks in CI, flag cleanup from the terminal.

### Track 2: AI Agents and Feature Flags
- The **Flag Agent** is an MCP server that plugs into the agent you already use, with whatever model you choose.
- Agents get **read tools** and **`propose_*` tools only**. There is **no apply tool**. Every change becomes a plan that a person approves in VS Code or an interactive terminal.
- It covers the lifecycle end to end: feature request → flagged rollout → experiment readout → incident kill switch → stale-flag cleanup.

## Screenshots

<!-- TODO(media): the four files below, ~1200 px wide -->
| Flag state on hover | PR check comment |
|---|---|
| <img src="docs/media/vscode-hover.png" alt="VS Code hover showing a flag's state in each environment" width="440"> | <img src="docs/media/pr-comment.png" alt="DevKit sticky comment on a pull request" width="440"> |
| **Agent proposes, you approve** | **Flag health in the terminal** |
| <img src="docs/media/agent-approve.gif" alt="An agent proposes a flag change and the user approves it in VS Code" width="440"> | <img src="docs/media/cli-health.png" alt="devkit health table in the terminal" width="440"> |

---

## Quick start

You need **Node 20+**, **pnpm** (`corepack enable` gives you the pinned version) and **Docker** (running).

```bash
node scripts/setup.mjs   # install, build, start self-hosted Flagsmith on http://localhost:8000, seed demo data
cd examples/demo-app
pnpm devkit health       # per-flag health dashboard
pnpm devkit check        # everything CI would run
```

The seed creates a demo organisation, project, three environments (development, staging, production), 8 flags and a 25% rollout. It writes `FLAGSMITH_ADMIN_KEY` to `.env`, and it keeps existing data if you run it again.

```
┌───────────────────────┬──────┬─────────────────────────┬─────────────┬───────────────────┐
│ Flag                  │ Age  │ Envs on                 │ Code refs   │ Status            │
│ old_pricing           │ 287d │ none                    │ 0           │ ● dead            │
│ new_checkout          │ 142d │ development, staging    │ 1 in 1 file │ ● stale candidate │
│ dark_mode             │ 8d   │ all                     │ 1 in 1 file │ ● active          │
└───────────────────────┴──────┴─────────────────────────┴─────────────┴───────────────────┘
```

Dashboard login for the local instance: see [`infra/flagsmith/seed/seed-data.ts`](infra/flagsmith/seed/seed-data.ts).

<details>
<summary><b>Try the VS Code extension</b></summary>

Fastest: open this repo in VS Code and press **F5** ("Run DevKit extension on demo-app").

Or build and install it:

```bash
pnpm --filter flagsmith-devkit build
pnpm --filter flagsmith-devkit package
code --install-extension packages/vscode/flagsmith-devkit-0.1.0.vsix --force
```

The extension's terminal commands need `node` on PATH.
</details>

<details>
<summary><b>Use DevKit in your own project</b></summary>

Open your project in VS Code, click the **Flagsmith DevKit** icon in the activity bar and press **Set up this project** (or run `node <DevKit>/packages/cli/dist/index.js init`). Setup shows what it will change and asks before writing anything:

- the config file, `.gitignore` and `.env`
- an optional `devkit` script (npm, yarn, pnpm or bun)
- the flags your code uses that Flagsmith doesn't have yet

Flag keys declared in enums or constant objects (`Feature.DOCUMENTS_REPLACE_FILE`) are resolved to their string value. **Set up GitHub workflow** (or `devkit workflow`) writes a workflow that uses this repo's action.
</details>

---

## Architecture

```mermaid
flowchart LR
    subgraph surfaces[Surfaces]
        VS[VS Code extension]
        CLI[devkit CLI]
        GA[GitHub Action]
        MCP[Flag Agent<br/>MCP server]
    end

    subgraph core[packages/core]
        API[Admin API client]
        SCAN[Code scanner]
        AN[Analysis<br/>stale · diff · deps · collisions · expiry]
        PLANS[Plan store<br/>.flagsmith-devkit/plans]
    end

    AGENT[Any AI agent<br/>Copilot · Claude Code · Cursor] -- read + propose_* --> MCP
    VS --> core
    CLI --> core
    GA --> core
    MCP --> core
    MCP -- propose --> PLANS
    HUMAN((Human)) -- approve in VS Code / terminal --> PLANS
    PLANS -- apply --> API
    API --> FS[(Self-hosted Flagsmith)]
    SDK[packages/sdk<br/>runtime + local overrides] -- Flags API --> FS
```

The agent never holds a write path: its tools stop at the plan store, and only a person moves a plan on to the Admin API.

---

## Features

### Catch mistakes in the editor
| Feature | CLI | VS Code | CI |
|---|:-:|:-:|:-:|
| **Unknown-key quick fix**: "did you mean…", or create the flag and regenerate types | `create` | quick fix | ✓ |
| **Hover and toggle**: state per environment, toggle in place | `toggle` | hover table | |
| **CodeLens**: state and rollout % per environment, last change, owner, expiry | | ✓ | |
| **Type-safe codegen**: TS/Python constants, stale flags marked `@deprecated` | `codegen` | regenerate command | `codegen --check` |
| **Flag search palette** | `list` | `Ctrl+Alt+F` | |
| **Environment switcher** | | status bar | |

### Keep flags clean
| Feature | CLI | VS Code | CI |
|---|:-:|:-:|:-:|
| **Flag health dashboard**: age, environments, references, verdict | `health` | tree colours | |
| **Stale detection**: missing keys, unused flags, fully rolled-out flags | `stale` | squiggles and hints | ✓ |
| **Code references** on any git host, including `FLAGS.X` aliases | `refs` | tree view, find usages | |
| **Expiry and ownership**: `// @flag-owner @alice @expires 2026-12-31` above a flag check | `health`, `check` | squiggles, hover, CodeLens | ✓ |

### Run experiments safely
| Feature | CLI | VS Code | CI |
|---|:-:|:-:|:-:|
| **Experiment bundles**: `EXPERIMENTS` + typed `experimentFlags()` helper, `exp:<name>` tags in Flagsmith, guard against editing running experiments | `experiments [sync]` | | `check --base` |
| **Collision guard**: shared files, components and routes, mutually exclusive `layer`s, a preview of the flag combinations users actually see | `collisions [--combos]` | webview | ✓ |
| **Create experiment**: guided flow with collision preview and layer suggestion; writes YAML (comments kept), creates flags and tags, regenerates types | `experiments create` | view button, hover link | |
| **Test generation**: a test file per flag or experiment covering every reachable on/off combination | `testgen [--check]` | command, hover link | `testgen --check` |

### Ship with confidence
| Feature | CLI | VS Code | CI |
|---|:-:|:-:|:-:|
| **PR check**: sticky comment, inline annotations, pass/fail | | | Action |
| **Environment diff**: flags that differ between environments | `diff` | | ✓ |
| **Flag dependencies** (`flags.deps.yaml`) + `isEnabledWithDeps()` | `check` | warnings, tree | ✓ |
| **Kill switch and suggestions**: auto-disable on a sustained metric breach, or only suggest turning flags off or back on | `watch`, `suggest` | | `watch --once` |
| **Local overrides** (`.flagsmith-local.json`, gitignored) + SDK wrapper | `local set/unset` | status bar, hover | |

---

## Flag Agent

An AI agent for the whole flag lifecycle, from a feature request to cleaning up the flag. **A human approves every change.** It has no model of its own: it plugs into the agent you already use.

```
you:    "roll new_checkout out to the beta segment in staging"
agent → propose_segment_override → Plan 20261128-143012-a1f3 is waiting for approval.
VS Code: "Agent proposed: new_checkout on for beta in staging"  [Review] [Reject]
you review and approve it → DevKit applies it through the Flagsmith Admin API → the agent sees status "applied"
```

### How approval works
- Agents only get **read tools** and **`propose_*` tools**. A propose tool saves a pending plan in `.flagsmith-devkit/plans/` with a preview: what changes, in which environments, who it affects, and which code uses the flag.
- **The MCP server has no apply tool.** Only a person applies a plan, from VS Code (*Pending changes* view, **Approve**) or from an interactive terminal (`devkit plan approve <id>` shows the change and asks you to confirm). It refuses to run without a terminal, so an agent can't approve its own plan.
- Plans that touch a protected environment (default `production`) ask for a second confirmation (`--yes-production` in the CLI).

### Set it up
| Where | How |
|---|---|
| **VS Code** (Copilot agent mode, any model) | Install the DevKit extension. It registers the MCP server automatically. |
| **Claude Code / Cursor / other MCP clients** | Run `Flagsmith: Write MCP config for other agents` in VS Code, or add `{"mcpServers":{"flagsmith-devkit":{"command":"npx","args":["devkit-mcp","--cwd","."]}}}` |
| **Terminal** | `devkit mcp` starts the server on stdio |

### What the agent can do
| Task | Agent tool / prompt | Also in |
|---|---|---|
| Change flags in plain English ("turn on dark_mode for beta in staging") | `propose_toggle`, `propose_segment_override`, `propose_set_value`; prompt `flag_ops` | |
| "Why does user_42 get this flag?" (identity override → segment → % bucket → default) | `explain_flag_for_identity` | |
| Stale flag cleanup | `stale_report`, `propose_delete_flag`; prompt `cleanup_stale_flags` | weekly Action |
| Feature request → flagged rollout | `list_feature_requests`; prompt `plan_feature_from_issue` | VS Code notification, Action, `devkit propose-feature` |
| Risky change → wrap it in a flag | `risk_scan`; prompt `wrap_risky_changes` | PR comment, `/flag approve`, `devkit review` |
| Flag hygiene (naming, description, owner, age) | `hygiene_report`; prompt `fix_hygiene` | PR comment |
| Incident kill switch | `incident_suspects`, `propose_kill_switch`; prompt `incident_response` | |
| Rollout impact (error rate with the flag on vs off) | `rollout_health` | `devkit watch` |
| "What's live" release notes | `whats_live`; prompt `release_notes` | |
| Experiment readout → roll out the winner | `experiment_readout`, `propose_experiment_rollout` | |
| Experiment ideas, AI config variants | prompts `experiment_ideation`, `ai_config_variants` | |

Experiment results come from `flags.experiments.results.json`, which holds simulated data for the demo. Rollout health reads any metrics URL. `node examples/demo-app/scripts/fake-metrics.mjs` serves fake metrics for the demo.

<details>
<summary><b>On GitHub: a model is optional, from any provider</b></summary>

| Event | Without a model | With a model |
|---|---|---|
| PR opened | Rule-based risk and hygiene comment | The model confirms, drops or adds findings and suggests flag names |
| `/flag approve <name>` (write access only) | Creates the flag (on in development only) | Also wraps the risky code and pushes a commit (same-repo branches only) |
| Issue labelled `feature` | Nothing (the editor still offers to plan it) | Proposal comment; `/flag approve` creates the flag and opens a draft PR |
| Weekly | Issue listing stale flags | Cleanup PR per stale flag |

| Where the model runs | Setup |
|---|---|
| Cloud provider | Repo secret `DEVKIT_LLM_API_KEY`, plus vars `DEVKIT_LLM_BASE_URL` / `DEVKIT_LLM_MODEL`. Any OpenAI-compatible API works (OpenAI, OpenRouter, Groq, Anthropic's compatible endpoint). |
| GitHub Models (no extra key) | Action input `use-github-models: true` and `permissions: models: read` |
| Ollama / private model | `runs-on: self-hosted` on a machine that can reach the model, with `DEVKIT_LLM_BASE_URL=http://localhost:11434/v1` |
| No CI | `devkit review` and `devkit propose-feature` run the same logic locally and read the same variables from `.env` |

See [`.github/workflows/devkit-agent.yml`](.github/workflows/devkit-agent.yml) for the full workflow.
</details>

---

## Reference

<details>
<summary><b>CLI reference</b></summary>

```
devkit init                        set up DevKit in a project (asks before writing)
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
</details>

<details>
<summary><b>GitHub Action</b></summary>

```yaml
- uses: FLASH2332/devkit-flagsmith/packages/action@main
  with:
    working-directory: .
    flagsmith-api-url: https://flags.example.com/api/v1
    flagsmith-admin-key: ${{ secrets.FLAGSMITH_ADMIN_KEY }}
    fail-on: error            # error | warning | info
```

[`devkit-demo.yml`](.github/workflows/devkit-demo.yml) starts a throwaway Flagsmith inside the job, seeds it, and runs the action on the demo app.
</details>

<details>
<summary><b>Local overrides at runtime (SDK)</b></summary>

```ts
import { initFlags } from "@flagsmith-devkit/sdk";
const flags = await initFlags({ environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY! });
flags.isFeatureEnabled("dark_mode"); // .flagsmith-local.json → Flagsmith → default
```

Local overrides are ignored when `NODE_ENV=production`.
</details>

<details>
<summary><b>Configuration files</b></summary>

| File | Purpose |
|---|---|
| `.flagsmith-devkit.json` | `projectId`, `environments`, scan globs and extra call names, codegen targets, `stale.maxAgeDays`, `expiry.warnDays`, `ownership.required` |
| `.flagsmith-devkit.json` (agent) | `protectedEnvironments`, `conventions` (namePattern, requireDescription, requireOwner, maxAgeDays), `risk.sensitivePaths`, `github.repo` / `featureLabel`, `experimentResults.file` |
| `flags.deps.yaml` | `rules: [{ child, requires }]` |
| `flags.experiments.yaml` | `experiments: [{ name, flags, owner, status, paths }]` |
| `.flagsmith-local.json` | local overrides (gitignored) |
| `.env` | `FLAGSMITH_API_URL`, `FLAGSMITH_ADMIN_KEY` (organisation API key); optional `DEVKIT_LLM_API_KEY`, `DEVKIT_LLM_BASE_URL`, `DEVKIT_LLM_MODEL`, `GITHUB_TOKEN` |
| `.flagsmith-devkit/plans/` | pending and applied agent plans (gitignored) |

See [`examples/demo-app`](examples/demo-app) for a working setup.
</details>

<details>
<summary><b>How DevKit uses Flagsmith</b></summary>

DevKit talks to the **Admin API** (`Authorization: Api-Key <org key>`):
- `GET /projects/{id}/features/` gives flags, descriptions, owners and `created_date`.
- `GET /environments/?project={id}` and `GET /environments/{key}/featurestates/` give per-environment state, values and segment overrides.
- `POST /projects/{id}/features/` creates a flag, `PATCH /environments/{key}/featurestates/{id}/` toggles one, and `DELETE /projects/{id}/features/{id}/` deletes one.
- The Flag Agent also uses `/features/feature-segments/` and `/features/featurestates/` (segment overrides), `/environments/{key}/identities/` with their traits and overrides (to explain who gets a flag), `GET /projects/{id}/segments/`, and `PATCH /projects/{id}/features/{id}/` (descriptions). Writes happen only when a person applies a plan.

The SDK wrapper reads the public **Flags API** (`GET /flags/`, `X-Environment-Key`).
</details>

<details>
<summary><b>Repository layout</b></summary>

```
packages/core     API client · config · scanner · cache · analysis · codegen · local overrides · plans
packages/cli      devkit binary (one file per command)
packages/vscode   extension: providers/ (hover, codelens, diagnostics, quick fix, completion), ui/, commands/
packages/action   GitHub Action (bundled dist/main.js is committed): check, flag-command, feature-issue, stale-cleanup
packages/mcp      Flag Agent MCP server (read tools, propose tools, prompts)
packages/sdk      runtime flag reader with local overrides
infra/flagsmith   docker-compose + seed script
examples/demo-app sample app used in the demo
docs/             plan, research and agent guide
```
</details>

## Development

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter flagsmith-devkit test:e2e "C:/path/to/Code.exe"   # extension end-to-end test in a real VS Code
```


---

## Team

<!-- TODO: fill in the team -->
| Name | GitHub |
|---|---|
| Ashwin V A | [Github](https://github.com/WinterSun23) |
| Jayadev D | [Github](https://github.com/FLASH2332) |

Built for **WeMakeDevs Toggle Wars**: Track 3 (Build on Open Source Flagsmith) and Track 2 (AI Agents and Feature Flags). Built with [Claude](https://claude.com/claude-code).

## License

[MIT](LICENSE)
