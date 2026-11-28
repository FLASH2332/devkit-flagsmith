# 🚩 Flagsmith DevKit

**Flag lifecycle tooling for self-hosted [Flagsmith](https://flagsmith.com), in your editor, terminal and CI.**

Flags live in a dashboard, but code lives in the editor. That gap causes real bugs. A mistyped key fails silently and falls back to the default. A flag gets tested in staging and never turned on in production. Dead flags pile up in the code. Two experiments quietly touch the same page.

DevKit is one shared core with three surfaces:

| Surface | Package | What you get |
|---|---|---|
| **CLI** | [`packages/cli`](packages/cli) | `devkit health`, `stale`, `diff`, `refs`, `codegen`, `check`, `local`, `toggle`, `watch`… |
| **VS Code** | [`packages/vscode`](packages/vscode) | Hover state per environment, CodeLens, squiggles with quick fixes, autocomplete, env switcher, local-override indicator, overlap matrix |
| **GitHub Action** | [`packages/action`](packages/action) | Runs every check on each PR, adds inline annotations, posts a sticky comment, passes or fails |

They all use [`packages/core`](packages/core): one Flagsmith Admin API client, one scanner, one config.

---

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

## Configuration

| File | Purpose |
|---|---|
| `.flagsmith-devkit.json` | `projectId`, `environments`, scan globs and extra call names, codegen targets, `stale.maxAgeDays`, `expiry.warnDays`, `ownership.required` |
| `flags.deps.yaml` | `rules: [{ child, requires }]` |
| `flags.experiments.yaml` | `experiments: [{ name, flags, owner, status, paths }]` |
| `.flagsmith-local.json` | local overrides (gitignored) |
| `.env` | `FLAGSMITH_API_URL`, `FLAGSMITH_ADMIN_KEY` (organisation API key) |

See [`examples/demo-app`](examples/demo-app) for a working setup.

## How DevKit uses Flagsmith

DevKit talks to the **Admin API** (`Authorization: Api-Key <org key>`):
- `GET /projects/{id}/features/` gives flags, descriptions, owners and `created_date`.
- `GET /environments/?project={id}` and `GET /environments/{key}/featurestates/` give per-environment state, values and segment overrides.
- `POST /projects/{id}/features/` creates a flag, `PATCH /environments/{key}/featurestates/{id}/` toggles one, and `DELETE /projects/{id}/features/{id}/` deletes one.

The SDK wrapper reads the public **Flags API** (`GET /flags/`, `X-Environment-Key`).

## Repository layout

```
packages/core     API client · config · scanner · cache · analysis · codegen · local overrides
packages/cli      devkit binary (one file per command)
packages/vscode   extension: providers/ (hover, codelens, diagnostics, quick fix, completion), ui/, commands/
packages/action   GitHub Action (bundled dist/main.js is committed)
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

Built for **WeMakeDevs Toggle Wars**, Track 3: Build on Open Source Flagsmith. Built with [Claude](https://claude.com/claude-code).
