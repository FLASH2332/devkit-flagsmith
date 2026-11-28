# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added (Flag Agent)
- `packages/mcp`: an MCP server any agent can use, with read tools and `propose_*` tools. No tool changes Flagsmith directly.
- Pending plans approved by a person in VS Code or with `devkit plan approve`.
- `devkit review`, `devkit propose-feature` and `devkit mcp`.
- Action modes for model-assisted PR review, `/flag approve`, feature issue proposals and stale cleanup. A model is optional.
- VS Code: Pending changes view, MCP registration and GitHub feature request notifications.

### Changed
- The Action now runs on Node 24 (`runs.using: node24`), and the workflows use `actions/checkout@v5`, `actions/setup-node@v5` and Corepack instead of `pnpm/action-setup`. This removes GitHub's Node 20 deprecation warning.
- Environment-drift findings mention partial rollouts, e.g. "off in production (25% rollout)".
- `devkit watch` exits with code 2 when it trips the kill switch, and refreshes the flag cache. Tested against a local metric endpoint: it disabled the flag once `error_rate` crossed the threshold.
- `devkit toggle` asks for confirmation (or `--yes`) before changing a `prod*` environment, because Flagsmith's open-source Admin API does not enforce change-request approvals.
- Feature states now come from `/features/featurestates/`, because `/environments/{key}/featurestates/` leaves out segment overrides.
- The seed only patches flags whose state differs, so "changed" times stay meaningful.
- Missing-key findings now include a "did you mean" suggestion in the CLI, the PR comment and the annotations.
- `devkit codegen` now uses the shared `runCodegen()` and reports unchanged files.

### Added
- Create-experiment flow: `devkit experiments create [name] --flags a,b --owner @x [--layer L] [--components …] [--routes …] [--status draft]` prompts for anything missing in a terminal and previews collisions with running experiments (offering a layer). It appends to `flags.experiments.yaml` while keeping comments and formatting, creates the flags (off) and `exp:` tags in Flagsmith, and regenerates types. VS Code adds a **Create experiment** button in the Flagsmith Flags view and a "Start experiment" hover link that walk through the same steps.
- Threshold suggestions: `devkit watch --mode suggest` recommends turning a flag off (metric above `--off-above`) or back on (below `--on-below`) without changing Flagsmith. `--mode kill` keeps auto-disabling (exit 2), `--once` gives one decision for CI or cron, `--rule <flag>` reads settings from `watch.rules`, and `devkit suggest` checks every rule and prints a table. The demo app gains `pnpm metrics`, a fake metrics server.
- `core`: `evaluateThreshold()` decides disable, enable or nothing from metric readings, with hysteresis (the last N readings must all agree) and awareness of the flag's current state. Adds `readMetric()` and a `watch.rules` config section.
- Test generation: `devkit testgen [key] [-x experiment] [--framework vitest|jest] [--force] [--check]` writes one test file per flag or experiment that covers every on/off combination users can get. Combinations ruled out by `flags.deps.yaml` or a shared layer become `it.skip` with the reason, and each code path reading the flags gets an `it.todo`. Edited files are never overwritten without `--force`, and `--check` fails CI when tests are missing or outdated. VS Code adds a **Generate flag tests** command and a hover link. Scanning now ignores `*.flags.test.*` files.
- Collision guard (feature 14) also detects shared components (inferred from the component enclosing each flag check) and routes (declared, or inferred from `app/` and `pages/` files). New `devkit collisions` command file.
- Experiment layers (14b): `layer:` in `flags.experiments.yaml` makes experiments mutually exclusive, so their overlap is reported as info. Codegen emits `LAYERS` and a deterministic `layerTraits(identity)`, and `experiments sync` creates the `layer_<layer>__<experiment>` trait segments.
- Combination preview (14c): `devkit collisions --combos`, the PR comment and the VS Code overlap view show which flag combinations users get in each environment, based on rollout %.
- Study checks for layers (trait timing, identity overrides, unenforced approvals, audit visibility) recorded in `docs/RESEARCH.md`.
- JSON Schemas for `.flagsmith-devkit.json`, `flags.deps.yaml` and `flags.experiments.yaml`, generated from the zod schemas (`pnpm --filter @flagsmith-devkit/core schemas`). The extension registers them so editors validate and autocomplete these files, and CI checks the schemas are current.
- `devkit experiments` lists experiments with each flag's state per environment and the files they touch. `devkit experiments sync [--dry-run]` creates missing experiment flags, tags each flag `exp:<name>` in Flagsmith and regenerates types.
- Running-experiment guard: `devkit check --base <ref>` and the Action (which defaults to the PR base) report an error when a running experiment's flag bundle changes, and a warning when a PR edits files a running experiment uses or removes a running experiment without marking it done.
- Flag expiry and ownership (feature 11): `@flag-owner` and `@expires` comment annotations, keyed or placed above a flag check. `devkit check` and the Action report expired flags as errors and flags expiring within `expiry.warnDays` as warnings, and can optionally require an owner. `devkit health` gains Owner and Expires columns, and VS Code shows them as diagnostics, in the hover and in CodeLens.
- `pnpm bootstrap` starts and seeds Flagsmith in one command, and `pnpm flagsmith:reset` wipes the local database.
- Rollout % per environment, computed from percentage-split segment overrides, in `devkit diff`, the hover table and CodeLens. The hover also lists segment override names.
- "Last changed by" from the Flagsmith audit log when the instance exposes it. CodeLens falls back to the flag owner on open-source self-hosted instances, which show 0 days of audit history.
- Seed: a 25% production rollout for `new_checkout`, and a check that the saved admin key still works.
- README with quick start, feature matrix, CLI reference, Action usage and the Flagsmith API surface used.
- SDK tests for override precedence.
- `vscode` extension: a hover table of per-environment state with actions, CodeLens rollout info (click to toggle), squiggles on unknown keys with quick fixes (did-you-mean, or create in Flagsmith and regenerate types), stale and dependency hints, flag-key autocomplete, a status-bar environment switcher, a local-override indicator, a Flagsmith Flags explorer view, an experiment overlap webview, a search palette (`Ctrl+Alt+F`), and an end-to-end test that runs in a real VS Code.
- `core`: `suggestKeys()` for "did you mean" fixes on mistyped keys, and `runCodegen()` so the CLI and VS Code share the codegen file writer.
- `action`: a GitHub Action that runs every check, adds inline annotations and a job summary, posts or updates a sticky PR comment (with the experiment overlap matrix), and fails based on `fail-on`.
- Workflows: `ci.yml` (typecheck, test, build, and a check that the committed action bundle is current) and `devkit-demo.yml` (starts Flagsmith, seeds it, and runs the action on the demo app).
- `sdk`: a zero-dependency runtime reader that resolves each flag from `.flagsmith-local.json`, then Flagsmith, then the caller's default. Local overrides are ignored when `NODE_ENV=production`.
- Demo app sources: checkout page with two colliding experiments, a dependency rule, a missing `promo_banner` key and a Python file.
- `cli`: the `devkit` commands `codegen [--check]`, `refs`, `stale`, `diff`, `health`, `local set|unset|list`, `list`, `create`, `toggle`, `delete`, `check [--fail-on]`, `collisions` (overlap matrix) and `watch` (kill switch), plus global `--cwd`, `--refresh` and `--json`.
- `core/codegen`: typed TypeScript and Python flag constants. Unhealthy flags are marked `@deprecated`, and the TypeScript output includes `FLAG_DEPENDENCIES`, `EXPERIMENTS` bundles and the `isEnabledWithDeps` / `experimentFlags` helpers.
- `core/local`: read and write `.flagsmith-local.json` overrides.
- `core/checks`: `runChecks()` combines every check into one report for the CLI, the Action and the editor.
- `core/analysis`: stale detection (missing / unused / stale), environment diff, flag dependency checks, the flag health verdict, and experiment collision detection, all returning a shared `Finding` type.
- `core`: a Flagsmith Admin API client (handles pagination and retries), a snapshot of every flag's state in every environment, zod-validated config loading (`.flagsmith-devkit.json`, `flags.deps.yaml`, `flags.experiments.yaml`, `.env`), a regex flag-reference scanner with alias support, and an on-disk snapshot cache.
- pnpm monorepo with `core`, `sdk`, `cli`, `action` and `vscode` packages, a shared tsconfig, and a pinned Node/pnpm toolchain.
- Docker Compose setup for self-hosted Flagsmith 2.295.2, plus `pnpm seed`, which creates the demo org, project, 3 environments and 8 flags with realistic ages.
- `examples/demo-app` with its `.flagsmith-devkit.json` config.
- Project plan (`docs/PLAN.md`), research notes on similar tools (`docs/RESEARCH.md`) and this changelog.
