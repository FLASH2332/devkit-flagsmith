# Flagsmith DevKit for VS Code

Flagsmith flags inside the editor, for self-hosted Flagsmith.

- **Hover** a flag key to see its state, value, segment overrides and last change in every environment. You can toggle it, override it locally, or open it in Flagsmith from the hover.
- **CodeLens** above each flag check shows the rollout state per environment. Click it to toggle the flag in the current environment.
- **Squiggles** mark unknown keys, and a **quick fix** offers "did you mean `new_checkout`?" or creates the flag in Flagsmith and regenerates types.
- A **hint** marks stale or dead flags, and a **warning** marks dependency violations from `flags.deps.yaml`.
- **Key autocomplete** works inside `isFeatureEnabled("…")` and similar calls.
- A **status bar environment switcher** changes which environment hovers, CodeLens and diagnostics use.
- A **local override indicator** in the status bar shows overrides from `.flagsmith-local.json`.
- The **Flagsmith Flags** explorer view lists each flag with its environments, code references and dependencies.
- **Experiment overlap matrix** (`Flagsmith: Show experiment overlap`).
- **Flag search palette** (`Ctrl+Alt+F`).

Activation requires a `.flagsmith-devkit.json` in the workspace and `FLAGSMITH_ADMIN_KEY` set in the environment or in a `.env` file.
