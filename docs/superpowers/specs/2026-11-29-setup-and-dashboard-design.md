# Easy setup and VS Code control centre: design and plan

Written Nov 29, 17:55 IST. Submission closes at 20:00 IST. Status: **tiers 1 and 2 built** on Nov 29 (approved: build on `agents-test`, then merge to `main`). The VS Code screens have not been tried by a person yet.

## Why

Using DevKit takes too many manual steps: several setup commands, hand-written config, and
commands that exist only in the terminal. The goal is to install the extension, press one
button, and do everything from VS Code.

## Time budget and cut line

| Time (IST) | Work |
|---|---|
| until 18:50 | Tier 1 |
| until 19:10 | Tier 2, only if tier 1 passes its checks |
| 19:10 to 20:00 | Manual test, publish to `main`, demo video, submission |
| after the hackathon | Tier 3 |

Times are estimates. Anything unfinished at its cut-off is left out, not shipped half done.

## All requests

| # | Request | Tier |
|---|---|---|
| 1 | `check` fails with a raw error | 1 |
| 2 | Configure models for the CLI | 1 |
| 3 | One command instead of four | 1 |
| 4 | FlagLens-like UI and live reload | UI: 1. App auto-reload: 3 |
| 5 | `.gitignore` and other setup in one command | 1 |
| 6 | Add DevKit to a project: startup prompt or one command | 1 |
| 7 | Enum keys whose names differ from the flag | 2 |
| 8 | Yarn and other package managers | 1 |
| 9 | Left sidebar to do everything | 1 |
| 10 | Flagsmith's own agent tools | answered, no build |
| A | Add MCP automatically | 2 (VS Code's own agent already has it) |
| B | Missing command palette commands | 1 |
| C | GitHub workflows and settings in VS Code | workflow: 2. Settings screen: 3 |
| D | All of the above in a VS Code dashboard | action list: 1. Web dashboard: 3 |

## Tier 1

1. **Bundled CLI.** Add `cli` as a second build entry of the extension, so `dist/cli.js` ships
   in the `.vsix`. New palette commands run it in an integrated terminal at the project root:
   health, check, stale, diff, collisions, experiments list and sync, review, suggest, watch,
   propose feature, approve plan, and delete flag. The terminal gives `plan approve` the
   interactive prompt it requires.
2. **Sidebar.** A DevKit icon in the activity bar holding **Actions** (grouped commands),
   **Flags** and **Pending changes**.
3. **`devkit init`.** Shows what it will change and asks first. It
   - asks for the Flagsmith URL and admin key (typed by the user, saved to `.env`), and warns
     if the URL is not local;
   - lets the user pick a project and writes `.flagsmith-devkit.json` with the real
     environment names, protecting any name that starts with `prod`, whatever its case;
   - adds `.env`, `.flagsmith-devkit/`, `.flagsmith-local.json`, `.devkit-cache.json` and
     `.mcp.json` to `.gitignore`;
   - adds a `devkit` script to `package.json` if there is one (works with npm, yarn, pnpm and
     bun);
   - lists flags the code uses that Flagsmith lacks, and creates them only after a yes.
   Existing files are kept: init only adds what is missing.
4. **Set up button.** The extension also starts in projects without a config and shows a
   welcome view with **Set up this project**, which runs init. Nothing happens without a click.
5. **One-command setup of the DevKit repo.** `node scripts/setup.mjs` runs install, build,
   start Flagsmith and seed through `corepack pnpm`, so no `corepack enable` is needed. It
   never deletes data.
6. **Fixes.** A missing project names the available ones and suggests `devkit init`.
   `propose-feature` loads `.env` before looking for a model. An action opens `.env` to
   configure the model.

## Tier 2

7. **Enum keys.** While scanning, collect string members from TypeScript `enum X {}` and
   `const X = {} as const` objects and Python `Enum` classes, keep those whose value is a known
   flag key, and resolve `X.MEMBER`. No new setting or command. bcgov/mds declares
   `export enum Feature { DOCUMENTS_REPLACE_FILE = "major_project_replace_file", ... }`
   (read from its `featureFlag.ts`; its Python side was not found).
8. **MCP for other agents.** Ask once, then write `.mcp.json` pointing at a copy of the server
   in the extension's storage folder, whose path survives updates.
9. **GitHub workflow.** A command writes `.github/workflows/devkit-agent.yml` using
   `FLASH2332/devkit-flagsmith/packages/action@<ref>`, then lists the secrets to add on GitHub.
   The user adds them. It never overwrites an existing file.

## Tier 3 (not today)

App auto-reload in the SDK, a settings screen, a web dashboard.

## Approaches

- **Chosen:** the extension runs the bundled CLI in a terminal. One implementation, every
  command available, output visible.
- **Native VS Code screen per command:** nicer, but far too slow to build today.
- **Web dashboard first:** looks best, but everything else would wait for it.

## Constraints

- Never type, print or commit a key. `.mcp.json` files with machine paths stay out of git.
- No co-author lines. Commit and push only when asked.
- Tests and typecheck pass before the extension is repackaged.

## Decisions for the project owner

1. **Branch.** Recommended: build on `agents-test`, because the dashboard includes commands
   (test generation, suggestions, experiments) that exist only there. `agents` would not get
   this work.
2. **Publishing.** `origin/main` does not contain the agent work. It needs to be merged and
   pushed before submitting, and the workflow's `<ref>` follows from that.

## Checks

- `devkit init` in an empty scratch folder against local Flagsmith, then `devkit check`.
- Scanner tests for enum members that differ from the key.
- Install the `.vsix`: sidebar appears, an action runs, Set up shows in a project with no config.
