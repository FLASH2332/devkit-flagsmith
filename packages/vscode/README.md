# Flagsmith DevKit for VS Code

Flagsmith flags inside the editor, for self-hosted Flagsmith.

- **Hover** a flag key to see its state, value, segment overrides and last change in every environment. You can toggle it, override it locally, or open it in Flagsmith from the hover.
- **CodeLens** above each flag check shows the rollout state per environment. Click it to toggle the flag in the current environment.
- **Squiggles** mark unknown keys, and a **quick fix** offers "did you mean `my_flag`?" or creates the flag in Flagsmith and regenerates types.
- A **hint** marks stale or dead flags, and a **warning** marks dependency violations from `flags.deps.yaml`.
- **Key autocomplete** works inside `isFeatureEnabled("…")` and similar calls.
- A **status bar environment switcher** changes which environment hovers, CodeLens and diagnostics use.
- A **local override indicator** in the status bar shows overrides from `.flagsmith-local.json`.
- The **Flagsmith Flags** explorer view lists each flag with its environments, code references and dependencies.
- **Experiment overlap matrix** (`Flagsmith: Show experiment overlap`).
- **Flag search palette** (`Ctrl+Alt+F`).

Activation requires a `.flagsmith-devkit.json` in the workspace and `FLAGSMITH_ADMIN_KEY` set in the environment or in a `.env` file.

## Flag Agent

AI agents can propose Flagsmith changes; only you can apply them.

- **MCP server, no setup.** The extension registers the Flagsmith DevKit MCP server (bundled as `dist/mcp.js`) with VS Code, so Copilot agent mode and other in-editor agents get the read tools, the `propose_*` tools and the prompts. No agent tool changes Flagsmith: each proposal is saved as a pending plan in `.flagsmith-devkit/plans/`.
- **Pending changes** in the explorer lists proposals waiting for approval (with a count badge), then recently decided ones. When an agent proposes something you get an `Agent proposed: …` notification with Review, Approve and Reject.
- **Review change** shows the title, the agent's reason, what changes in each environment and the code it touches, plus any evidence. **Approve & apply** applies the plan to Flagsmith with a progress notification and shows `✓`/`✗` per action; plans that touch a protected environment (`protectedEnvironments`, default `production`) ask again in a modal first. **Reject** marks it rejected and nothing changes.
- **Flagsmith: Write MCP config for other agents** writes `.mcp.json` (Claude Code, Cursor) and optionally `.vscode/mcp.json`, pointing at the bundled server for this workspace. Existing servers in those files are kept.
- **Feature requests.** Every 5 minutes the extension checks the GitHub repo (`github.repo`, or the `origin` remote) for open issues labelled `github.featureLabel` (default `feature`), using your VS Code GitHub sign-in or `GITHUB_TOKEN` when available. A new issue shows `Feature request #N: …` with **Plan with agent**, which opens agent chat with a planning prompt (or copies it to the clipboard). Run `Flagsmith: Check GitHub feature requests` to check now.

Logs go to the **Flagsmith DevKit Agent** output channel.

## Sidebar and setup

The **Flagsmith DevKit** icon in the activity bar holds **Actions** (every command), **Flags** and
**Pending changes**. In a project without `.flagsmith-devkit.json` it shows **Set up this project**,
which runs `devkit init` in a terminal and asks before changing anything. Reports (checks, health, stale, environment differences, risk review, experiments,
metric suggestions, agent changes) open in a panel. Terminal commands need
`node` on PATH.

- The MCP offer can also add **Flagsmith's official MCP server** (hosted for Flagsmith Cloud, a
  local container for self-hosted). It changes flags directly, without DevKit's approval step.

- **Fix flag typos** replaces a mistyped key everywhere after you confirm (also a quick fix).
- **Set up GitHub workflow** previews the workflow, signs in to GitHub and, only when you confirm,
  opens a pull request or commits it. You add the secrets on GitHub.
- **Remove DevKit from this project** (`devkit reset`) lists what it will delete or edit and asks first.
- **Stop** and **Reset local Flagsmith** manage the DevKit repository's Docker setup.
