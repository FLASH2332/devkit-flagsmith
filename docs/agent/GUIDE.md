# DevKit guide: what's here, how to check it, and trying it on real repos

Written Nov 28 for branch `agents-test`. Commands are PowerShell.

## Start here

Setup is now simpler: see "Easy setup" in the [README](../../README.md) (`node scripts/setup.mjs`, then the DevKit icon in VS Code and **Set up this project**). `corepack enable` is only needed for the bare `pnpm` commands below.

1. Run `corepack enable` once in an administrator terminal (section 2). Without it the `pnpm` commands fail.
2. Reset the test data (section 2).
3. Do the most important untested check, the agent in VS Code (section 3.3): press F5, ask Copilot to turn a flag on, then approve it.
4. To try a real codebase, start with bcgov/mds (sections 4 and 5).

Known bugs, fixed and open, are in section 6.

## 1. What's in the project

| Surface | Package | What it does |
|---|---|---|
| Core | `packages/core` | Flagsmith API client, code scanner, checks, codegen, plans, agent analysis, optional model client |
| CLI | `packages/cli` | `health`, `check`, `stale`, `refs`, `diff`, `codegen`, `collisions`, `experiments`, `testgen`, `suggest`, `watch`, `local`, `list/create/toggle/delete`, `plan`, `review`, `propose-feature`, `mcp` |
| MCP server | `packages/mcp` | 15 read tools, 8 `propose_*` tools, 9 prompts. No tool changes Flagsmith |
| VS Code | `packages/vscode` | Hover, CodeLens, quick fixes, flag tree, env switcher, overlap view, test generation, experiment creation, Pending changes (approve/reject), MCP registration, GitHub feature request notices |
| GitHub Action | `packages/action` | PR check, risk review, `/flag approve`, feature issue proposals, stale cleanup. A model is optional |
| SDK | `packages/sdk` | Runtime flag reader with local overrides and `mockFlags` |

`testgen`, `suggest`, experiment creation and the richer `watch` come from the demo branch, so they are on `agents-test` and not on `agents`.

## 2. Setup (once)

`pnpm` is not on PATH on this machine, and some scripts call `pnpm` themselves (`bootstrap`, the F5 build task). Enable it once from an **administrator** terminal:

```powershell
corepack enable
```

Then, in the repo, with Docker Desktop running:

```powershell
pnpm install
```

```powershell
pnpm -r --filter "./packages/**" build
```

```powershell
pnpm flagsmith:reset
```

```powershell
pnpm bootstrap
```

Also delete the old test plans, or they show up under Pending changes:

```powershell
Remove-Item -Recurse -Force examples/demo-app/.flagsmith-devkit/plans -ErrorAction SilentlyContinue
```

The dashboard is at http://localhost:8000 (login in `infra/flagsmith/seed/seed-data.ts`).

## 3. How to verify

"Checked" means it passed on Nov 28 against local Flagsmith. "Yours" means nobody has tried it yet.

### 3.1 Automated tests (checked)

On Nov 29 typecheck was clean and all 194 tests passed on `agents-test`.

```powershell
pnpm -r typecheck
```

```powershell
pnpm -r --filter "./packages/**" test
```

### 3.2 CLI (checked unless noted)

```powershell
cd examples/demo-app
```

| Command | You should see |
|---|---|
| `pnpm devkit health` | A table of 8 flags with age, environments and status (yours) |
| `pnpm devkit check` | An expired `new_checkout`, an experiment collision, unused `old_pricing` |
| `pnpm devkit refs new_checkout` | `src/CheckoutPage.tsx` (yours) |
| `pnpm devkit diff staging production` | Flags that differ (yours) |
| Edit `src/payments/charge.ts`, then `pnpm devkit review --base HEAD --no-model` | The file is flagged as risky with a suggested flag name. Undo the edit afterwards |
| `pnpm devkit testgen --check` | Tests reported unchanged |
| `pnpm devkit suggest` | Rules listed. Run `pnpm metrics` in another terminal first, otherwise it says the metric is unavailable |
| `pnpm devkit propose-feature 1` | `No model configured` |

### 3.3 Agent in VS Code (yours: the most important check)

1. Open the DevKit repo in VS Code and press **F5**. A second window opens on the demo app.
2. In that window sign in to Copilot, open Copilot Chat, choose **Agent** mode, and check that **Flagsmith DevKit** is in the tools list. If it isn't, try starting it from **MCP: List Servers** in the command palette.
3. Try these, one at a time:

| Ask | Expect |
|---|---|
| "Which flags are stale?" | A table, no approval needed |
| "Why does user_42 see search_v2 in staging?" | Matched segment `beta_testers` |
| "Why does user_7 see search_v2 in staging?" | Identity override |
| "Turn search_v2 on in staging" | A notification, an item in **Pending changes**, dashboard unchanged |
| "Turn dark_mode off in production" | Same, plus a second confirmation when you approve |
| "Roll out the winner of checkout_button_test" | A plan with the experiment readout as evidence |
| "Roll out the winner of checkout_pricing_test" | Refused: sample ratio mismatch |

4. Click **Review**, check the page, click **Approve & apply**, and confirm the change in the dashboard.
5. Reject another plan and confirm nothing changed.

### 3.4 Terminal approval (yours)

```powershell
pnpm devkit plan list
```

```powershell
pnpm devkit plan approve <id>
```

It shows the plan and asks `y/N`. A production plan also needs `--yes-production`. Run it in PowerShell or the VS Code terminal. Git Bash may be treated as "no terminal" and refused.

### 3.5 Other agents (yours)

In VS Code run **Flagsmith: Write MCP config for other agents**, then start Claude Code or Cursor in that folder and ask the same questions. The server itself was checked end to end.

### 3.6 Kill switch demo

```powershell
node scripts/fake-metrics.mjs
```

Then ask the agent: "Check rollout health for new_checkout in production using http://localhost:4319/metrics, threshold 1. If it's hurting, propose turning it off." The fake data shows `new_checkout` as unhealthy.

### 3.7 With a model (yours)

Any OpenAI-compatible endpoint. For local Ollama, set these in the terminal:

```powershell
$env:DEVKIT_LLM_API_KEY = "ollama"; $env:DEVKIT_LLM_BASE_URL = "http://localhost:11434/v1"; $env:DEVKIT_LLM_MODEL = "<a model you pulled>"
```

Then `pnpm devkit review --base HEAD` should say `Model: used`, and `pnpm devkit propose-feature --file <request.md>` should print a flag, rollout and skeleton.

### 3.8 GitHub Action (yours)

GitHub's runners can't reach Flagsmith on your machine. Use a reachable Flagsmith (Flagsmith Cloud or a self-hosted runner), set the secrets in `.github/workflows/devkit-agent.yml`, and walk the "GitHub Action agent modes" list in [TESTING.md](TESTING.md).

## 4. Running it on another repo

**Safety first:** use a clone, and a project in your **local** Flagsmith. Never give it the key of a real Flagsmith. If the repo's `.env` sets `FLAGSMITH_API_URL`, the variables below override it, so set both.

**Limits to know**
- Only JavaScript, TypeScript and Python are scanned by default.
- It matches string keys in known calls (`isFeatureEnabled`, `hasFeature`, `getValue`, `getFeatureValue`, `getFlag`, `useFlag`, `useFlags([...])`, `is_feature_enabled`, `get_feature_value`) plus names you add in `scan.functions`.
- Generic names such as `getValue("email")` in form code are reported as missing flags. The built-in names can't be removed; narrow `scan.include`.
- Enum and constant members (`Feature.TSF_V2`) are resolved to their string values automatically. Don't run `codegen` on such a repo unless you want generated constants.

**Steps**

1. In the local dashboard create a new project and note its ID from the URL. Give it environments named exactly `development`, `staging` and `production` (lower case). The dashboard may create differently named ones. Names are case-sensitive: a `Production` environment would get **no production confirmation**. If you keep other names, put them in both `environments` and `protectedEnvironments`.
2. Clone the repo **outside** the DevKit folder, and never commit its code into DevKit (this matters most for GPL and AGPL code). Add `.flagsmith-devkit.json` at the clone's root (examples below), and add `.flagsmith-devkit/`, `.flagsmith-local.json` and `.devkit-cache.json` to its `.gitignore`. In the examples, `projectId` 2 and 3 are placeholders: use your project's ID.
3. Point the tools at local Flagsmith. Copy the key from DevKit's `.env`:

```powershell
$env:FLAGSMITH_API_URL = "http://localhost:8000/api/v1"; $env:FLAGSMITH_ADMIN_KEY = "<key from D:\Projects\devkit-flagsmith\.env>"
```

```powershell
$cli = "D:\Projects\devkit-flagsmith\packages\cli\dist\index.js"
```

4. Create the flags the code expects. For plain string keys:

```powershell
(node $cli --json stale | ConvertFrom-Json) | Where-Object check -eq "missing" | Select-Object -ExpandProperty flag -Unique | ForEach-Object { node $cli create $_ }
```

   Check the list first by running `node $cli stale`, so false positives don't become flags.

5. Run `node $cli health`, `node $cli check`, `node $cli refs`.
6. VS Code, from the same terminal so it inherits the variables (close other VS Code windows first):

```powershell
code --extensionDevelopmentPath=D:\Projects\devkit-flagsmith\packages\vscode .
```

New projects start empty: turn some flags on in some environments, or ask the agent to propose it, so drift and rollout features have something to show.

### Config for bcgov/mds

```json
{
  "apiUrl": "http://localhost:8000/api/v1",
  "projectId": 2,
  "environments": ["development", "staging", "production"],
  "scan": { "include": ["services/**/*.{ts,tsx,js,py}"], "exclude": ["**/node_modules/**", "**/dist/**", "**/tests/**"] },
  "codegen": { "constName": "Feature" }
}
```

Its flag keys are listed in `services/common/src/utils/feature_flags.json` (37 when checked), so create them from that file:

```powershell
(Get-Content services/common/src/utils/feature_flags.json -Raw | ConvertFrom-Json).PSObject.Properties.Name | ForEach-Object { node $cli create $_ }
```

### Config for Flagsmith/flagsmith

```json
{
  "apiUrl": "http://localhost:8000/api/v1",
  "projectId": 3,
  "environments": ["development", "staging", "production"],
  "scan": {
    "include": ["frontend/**/*.{ts,tsx,js,jsx}"],
    "exclude": ["**/node_modules/**", "**/dist/**", "**/__tests__/**"],
    "functions": ["getFlagsmithHasFeature", "getFlagsmithValue", "flagsmithFeatureExists"]
  }
}
```

## 5. Repositories

Facts below were read from GitHub's public API on Nov 28. None of these repos has been cloned or run with DevKit. Check each LICENSE file before reusing code. The enum-key and false-positive behaviour in section 4 was tested only on sample lines of code.

### Official (github.com/Flagsmith)

| Repo | License | Use it for |
|---|---|---|
| [flagsmith](https://github.com/Flagsmith/flagsmith) | BSD-3-Clause | The platform itself, which uses its own flags in the frontend. Best official test |
| [flagsmith-js-examples](https://github.com/Flagsmith/flagsmith-js-examples) | BSD-3-Clause | Small apps: React, Next.js, Nuxt, Svelte, Remix, A/B testing. Good smoke tests |
| [flagsmith-js-client](https://github.com/Flagsmith/flagsmith-js-client), [flagsmith-nodejs-client](https://github.com/Flagsmith/flagsmith-nodejs-client), [flagsmith-python-client](https://github.com/Flagsmith/flagsmith-python-client) | BSD-3-Clause | SDKs whose call names DevKit matches |
| Java, .NET, Go, Ruby, PHP, Rust, Swift, Kotlin and Flutter clients | BSD-3-Clause | Not scanned by default |
| [flagsmith-cli](https://github.com/Flagsmith/flagsmith-cli) | MIT | Official CLI |
| [self-hosted](https://github.com/Flagsmith/self-hosted) | check | Local environment setup |

### Third-party applications

| Repo | License | Size and activity | Fit |
|---|---|---|---|
| [bcgov/mds](https://github.com/bcgov/mds) | Apache-2.0 | About 3,100 source files, pushed Nov 26 | **Best choice.** British Columbia government mining system, React and Python, about 37 flags. Uses enum keys, so apply the config above; members whose names differ from the key are missed |
| [budproj/execution-mode](https://github.com/budproj/execution-mode) | Apache-2.0 | About 1,900 source files, pushed Mar 2026 | Large React app with a Flagsmith provider and user traits. How many flags it checks is unverified |
| [NoRiskClient/noriskclient-launcher](https://github.com/NoRiskClient/noriskclient-launcher) | GPL-3.0 | About 900 files, 199 stars, pushed Nov 27 | Active desktop app. Flagsmith use looks like mostly remote config; the Rust side isn't scanned. It hard-codes an environment ID, so don't run the app against their service |
| [typeofweb-org/devfaq](https://github.com/typeofweb-org/devfaq) | AGPL-3.0 | Small, pushed Sep 2026 | Clean server-side use, but only one flag. Needs `isFlagEnabled` in `scan.functions` |
| [WasiqB/ultra-reporter-app](https://github.com/WasiqB/ultra-reporter-app) | AGPL-3.0 | Small, pushed Jan 2026 | Its own feature-toggle package with two flags |

**Suggested order:** a `flagsmith-js-examples` app (10 minutes), then bcgov/mds (real value), then Flagsmith itself.

## 6. Bugs: fixed and still open

Status on Nov 29.

### Fixed

- **Live testing:** all four bugs. Segment override values were rejected, updating an override crashed, and "why this flag" missed segment matches and got percentage rollouts wrong.
- **Final code review:** all six important findings, including an agent being able to approve its own plan and plans getting stuck as "approved".
- **Earlier reviews:** the important findings on each part, such as forged bot comments and unsafe file writes.

### Open, worth fixing now

| Issue | Effect |
|---|---|
| A segment override proposal doesn't check that the segment exists | A typo is only caught after you approve, and the plan is marked failed |
| `/flag approve` trusts any member or collaborator | Someone with read-only access could create a flag |

### Open, can wait

- If the CLI and VS Code approve the same plan at almost the same instant, both could apply it.
- The example GitHub workflow runs the pull request's own code with the admin key. Forks get no secrets. The README should say to pin a released version when copying it.
- The agent can update a flag's description, but not its tags or owners as the design listed.
- In one plan that creates a flag without turning it on and then changes it, the later step would fail. Nothing builds such a plan today.
- The risk review checks for a flag per file, not per changed block.
- On other codebases, the scanner reports false positives such as `getValue("email")`. Enum and constant members are now resolved automatically.

### Not tested

The VS Code screens, a successful `devkit plan approve` in an interactive terminal, any run with a model, GitHub Actions and GitHub feature requests. These could still turn up bugs.

## Sources

- [Flagsmith on GitHub](https://github.com/flagsmith)
- [Flagsmith/flagsmith](https://github.com/Flagsmith/flagsmith)
- [Flagsmith open source](https://www.flagsmith.com/open-source)
- [Flagsmith TypeScript repositories](https://github.com/orgs/Flagsmith/repositories?language=typescript&type=all)
- [Go client docs](https://docs.flagsmith.com/clients/go)
- [Next.js example](https://www.flagsmith.com/blog/typescript-feature-flags-next-js-example)
- [GitHub API, official repos](https://api.github.com/orgs/Flagsmith/repos)
- [ecosyste.ms dependents](https://repos.ecosyste.ms/api/v1/usage/npm/flagsmith/dependencies)
- [bcgov/mds](https://github.com/bcgov/mds)
