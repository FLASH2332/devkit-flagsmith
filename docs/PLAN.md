# Flagsmith DevKit — Plan

> Living document. Tick items as they land; record changes in `CHANGELOG.md`.

## Context
Hackathon project (WeMakeDevs Toggle Wars, Track 3). The deadline is Nov 29, 8:00 PM IST, and the repo currently holds only an initial commit (`README.md`, `.gitignore`). The goal is a TypeScript monorepo: one shared `core` library used by a CLI, a VS Code extension and a GitHub Action, running against self-hosted Flagsmith. Files are grouped by responsibility (one folder per concern), not left flat.

Machine already has: Node 22.16, pnpm 10.11.1, Docker 29.8. No other installs needed.

## Project docs and workflow (requested)
- **`docs/PLAN.md`**: this plan, committed first and kept up to date as scope changes. Each build step is a checklist item that gets ticked off.
- **`docs/RESEARCH.md`**: notes on similar tools and the patterns we borrow (summary below).
- **`CHANGELOG.md`**: [Keep a Changelog](https://keepachangelog.com) format. New entries go under `## [Unreleased]` in Added/Changed/Fixed. Every commit that changes behavior also updates the changelog.
- **Small incremental commits** (no co-author trailers; Claude is credited in the README) in Conventional Commits style (`chore:`, `feat(core):`, `feat(cli):`, `docs:`, `test:`). One logical unit per commit, roughly one commit per sub-step below, always building. Work happens on `main` because this is a solo hackathon repo and the user asked for commits there. Nothing is pushed unless the user asks.

## Research: patterns borrowed from similar tools
| Tool | Pattern | How DevKit uses it |
|---|---|---|
| LaunchDarkly `ld-vscode` | Hover details, flag-key **autocomplete**, flag **explorer tree**, CodeLens | Hover, CodeLens, add a `CompletionItemProvider` for flag keys (cheap win), plus a flags tree view |
| LaunchDarkly `ld-find-code-refs` | Scanner doesn't care where code is hosted; runs in CLI/CI; supports **aliases** (refs through constants like `FLAGS.NEW_CHECKOUT`) | Scanner treats generated codegen constants as aliases of the flag key, so refs are counted either way |
| ConfigCat `configcat scan` | Scan warns about keys that **no longer exist** in the dashboard | `stale` reports missing keys as their own category |
| PostHog VS Code ext | Stale-flag cleanup that keeps the winning branch; warns that **100% rollout ≠ safe to delete** | Health verdict says "fully rolled out, review before removing" instead of auto-deleting |
| DevCycle | CLI and IDE share one backend; the CLI also edits flags | Same idea as our `core` package; `local`/toggle commands |
| Flagsmith Code References | Exists, but only GitHub-linked and dashboard-only | Our angle: local, works with any git host, lives in the editor and CI. Mention this in the README |

API facts to confirm against local Swagger (`http://localhost:8000/api/v1/docs/`): auth header is `Authorization: Api-Key <org key>`; `GET /api/v1/projects/{id}/features/`; `GET /api/v1/environments/{env_key}/featurestates/`; `PATCH /api/v1/environments/{env_key}/featurestates/{id}/`.

## Tooling (the Node equivalent of uv)
- **pnpm** plays uv's role: package manager, workspaces, lockfile, fast installs. `node_modules` per project acts as the venv.
- Pin versions like `.python-version` / `uv.lock` do:
  - `.nvmrc` → `22`, plus `"engines": {"node": ">=20"}` in the root `package.json`
  - `"packageManager": "pnpm@10.11.1"` (Corepack enforces it)
  - `pnpm-lock.yaml` is committed
- **tsx** plays the `uv run script.py` role: runs `.ts` files directly (seed script, CLI in dev).

## Folder structure
```
devkit-flagsmith/
├── packages/                     # everything that ships
│   ├── core/                     # @devkit/core: shared logic, no UI
│   │   └── src/
│   │       ├── api/              # Flagsmith Admin API client
│   │       │   ├── client.ts     #   fetch wrapper, auth header, errors
│   │       │   ├── flags.ts      #   list/create/patch features
│   │       │   ├── environments.ts # envs + per-env feature states
│   │       │   └── types.ts
│   │       ├── config/           # all repo config files
│   │       │   ├── schema.ts     #   zod schemas (devkit.json, deps.yaml, experiments.yaml, local.json)
│   │       │   └── load.ts       #   find + parse + validate
│   │       ├── scanner/          # find flag usages in code
│   │       │   ├── patterns.ts   #   regexes (isFeatureEnabled('x'), getValue, generated consts)
│   │       │   ├── annotations.ts #  @flag-owner / @expires
│   │       │   └── scan.ts       #   -> FlagRef { key, file, line, col }
│   │       ├── cache/cache.ts    # in-memory + .devkit-cache.json with TTL
│   │       ├── analysis/         # pure functions: data in, findings out
│   │       │   ├── stale.ts      #   (3)
│   │       │   ├── env-diff.ts   #   (6)
│   │       │   ├── deps.ts       #   (8)
│   │       │   ├── expiry.ts     #   (11)
│   │       │   ├── health.ts     #   (N1)
│   │       │   └── collisions.ts #   (14)
│   │       ├── codegen/          # (1a/1b)
│   │       │   ├── typescript.ts
│   │       │   └── python.ts
│   │       ├── local/overrides.ts # read/write .flagsmith-local.json (N2)
│   │       └── index.ts          # public exports only
│   │
│   ├── sdk/                      # @devkit/sdk: runtime wrapper for apps (N2)
│   │   └── src/index.ts          # local file -> Flagsmith -> default
│   │
│   ├── cli/                      # `devkit` binary
│   │   └── src/
│   │       ├── index.ts          # commander setup
│   │       ├── commands/         # one file per subcommand
│   │       │   ├── codegen.ts  refs.ts  stale.ts  diff.ts
│   │       │   ├── health.ts   local.ts  check.ts  watch.ts  flags.ts (list/create/toggle/delete)
│   │       └── output/           # tables, colors, JSON mode
│   │
│   ├── vscode/                   # VS Code extension
│   │   ├── package.json          # contributes: commands, config, views
│   │   └── src/
│   │       ├── extension.ts      # activate(): wires everything
│   │       ├── state.ts          # current env, flag data, refresh events
│   │       ├── providers/        # language features
│   │       │   ├── hover.ts  codelens.ts  code-actions.ts  diagnostics.ts  completion.ts
│   │       ├── ui/               # chrome around the editor
│   │       │   ├── status-bar.ts    # env switcher + local override indicator
│   │       │   ├── flags-tree.ts    # flags → envs, refs, dependencies
│   │       │   └── overlap-webview.ts
│   │       └── commands/         # toggle, search palette, regenerate
│   │
│   └── action/                   # GitHub Action
│       ├── action.yml
│       ├── src/
│       │   ├── main.ts           # run checks via core, set pass/fail
│       │   └── comment.ts        # markdown report + upsert sticky comment
│       └── dist/index.js         # bundled, committed (Actions requirement)
│
├── infra/                        # local Flagsmith
│   └── flagsmith/
│       ├── docker-compose.yml
│       └── seed/seed.ts          # creates project, dev/staging/prod, demo flags
│
├── examples/
│   └── demo-app/                 # small React/TS app used in the demo video
│       ├── src/CheckoutPage.tsx ...
│       ├── .flagsmith-devkit.json
│       ├── flags.deps.yaml
│       └── flags.experiments.yaml
│
├── docs/
│   ├── PLAN.md                   # living plan + checklist
│   └── RESEARCH.md               # similar-tool patterns
│
├── .github/workflows/
│   ├── ci.yml                    # typecheck + test + build
│   └── devkit-demo.yml           # uses ./packages/action on demo-app
│
├── package.json                  # scripts, engines, packageManager
├── pnpm-workspace.yaml           # packages/*, examples/*
├── tsconfig.base.json            # shared compiler options
├── CHANGELOG.md
├── .nvmrc  .env.example  .gitignore   # .gitignore adds .env, .flagsmith-local.json, dist (except action), .devkit-cache.json
└── README.md
```

## Dependencies (kept minimal)
- core: `zod`, `yaml`, `fast-glob`
- cli: `commander`, `picocolors`, `cli-table3`
- action: `@actions/core`, `@actions/github`
- sdk: `flagsmith-nodejs` (peer dependency)
- dev (root): `typescript`, `tsup`, `esbuild`, `tsx`, `vitest`, `@types/node`, `@types/vscode`, `@vscode/vsce`

## Configuration and auth
- `.env` (gitignored): `FLAGSMITH_API_URL`, `FLAGSMITH_ADMIN_KEY` (organisation API key, sent as the `Authorization: Api-Key …` header). `.env.example` is committed.
- `.flagsmith-devkit.json`: project id, environment names to keys, scan globs, call patterns, codegen targets, cache TTL.

## Build order (follows the demo story)
- [x] 0. **Docs**: `docs/PLAN.md`, `docs/RESEARCH.md`, `CHANGELOG.md` (commit: `docs: add plan, research notes and changelog`).
- [x] 1. **Foundation**: workspace files, tsconfigs, the 5 package skeletons, docker-compose + seed. `pnpm build` passes.
- [x] 2. **core**: api, config, scanner (with vitest tests), cache.
- [x] 3. **CLI**: `codegen` (1a), `refs` (2), `stale` (3), `diff` (6), `health` (N1), `local set/unset` (N2) + sdk wrapper.
- [x] 4. **Deps + collisions**: `deps.ts` (8) and `collisions.ts` (14, simple version: experiments sharing a file). Add a `check` command that runs every check.
- [x] 5. **Action** (7): runs `check`, posts a sticky comment, fails on errors. Bundle with esbuild into `dist/`.
- [x] 6. **VS Code** (Nov 28): diagnostics + quick-fix (5), hover/toggle (4), CodeLens (9), env switcher (10), local-override status bar, overlap webview, search palette (12).
- [ ] 7. **Ship** (README done; demo video and submission still to do)
- [x] 8. **Last-priority items (Nov 28)**: expiry & ownership (11); experiments sync, JSON schemas and running-experiment guard (1b); component/route collisions, layers and combination preview (14, 14b, 14c); rollout % and last change in CodeLens (9); study checks (see RESEARCH.md); `watch` tested; one-command `pnpm bootstrap`; clean-clone install verified. Out of scope by decision: the "Should this be a flag?" agent (13). (Nov 29): README, demo-app polish, video. Stretch only if time remains: expiry (11), bundle helper (1b), watch (N3), agent (13).
- [x] 9. **Extra features (Nov 28)**: test generation (`devkit testgen`, VS Code command), threshold suggestions (`watch --mode suggest`, `devkit suggest`, `watch.rules`), create-experiment flow (`devkit experiments create`, VS Code button). Layers were already done in step 8.

## Verification
- `pnpm install && pnpm -r build && pnpm -r test` passes.
- `docker compose -f infra/flagsmith/docker-compose.yml up -d`, then `pnpm seed`. Dashboard loads at localhost:8000 and shows the 3 environments.
- In `examples/demo-app`: `pnpm devkit health`, `refs`, `stale` and `diff` print correct output against the seeded data.
- Press F5 in `packages/vscode` to open the Extension Development Host on demo-app. Typing `'new_chekout'` shows a squiggle, and the quick-fix creates the flag. Hover and CodeLens show per-env state.
- Open a PR in the repo. `devkit-demo.yml` posts the comment, and the check fails when there's a collision.

## Flag Agent (Track 2, branch `agents`)
Spec: `docs/superpowers/specs/2026-11-28-flag-agent-mcp-design.md`. Build plan and status: `docs/superpowers/plans/2026-11-28-flag-agent-mcp.md`.
- [x] Pending plans with human approval (core, CLI, VS Code)
- [x] MCP server: read tools, propose-only write tools, prompts
- [x] CLI: `plan`, `review`, `propose-feature`, `mcp`
- [x] GitHub Action: model-optional review, `/flag approve`, feature issues, stale cleanup
- [x] VS Code: MCP registration, Pending changes view, feature request notifications
- [x] Demo data and README
- [ ] Live testing (`docs/agent/TESTING.md`)
- [ ] Demo video and submission (Nov 29, 8:00 PM IST)
- [ ] Follow-up: `@flagsmith` chat participant (`docs/agent/FOLLOWUPS.md`)
