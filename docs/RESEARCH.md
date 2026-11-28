# Research: similar tools

These are patterns from other feature-flag developer tools, collected for ideas. DevKit does not copy any of their code or UI.

## LaunchDarkly: `ld-vscode` extension
- The extension shows a hover tooltip with flag details when the cursor is over a flag key.
- It autocompletes flag keys inside SDK calls.
- An explorer tree lists all flags, and CodeLens shows status above flag checks.
- Aliases let hover work on constants that wrap a key, not just on the raw string.
- **We take:** hover, CodeLens, a flag-key `CompletionItemProvider`, a tree view, and alias support (generated constants count as references).

## LaunchDarkly: `ld-find-code-refs`
- It's a standalone scanner that works with any git host and runs from the CLI or in CI.
- Results are grouped per repository and shown in the dashboard.
- **We take:** a scanner in `core` that has no host dependency, used by the CLI, CI and the editor.

## ConfigCat: `configcat scan`
- This CLI scan finds references and warns about keys that no longer exist in the dashboard.
- **We take:** `stale` reports *missing in Flagsmith* separately from *unused in code*.

## PostHog VS Code extension
- It finds references using the AST, and its stale-flag cleanup keeps the winning code branch.
- Its docs warn that a flag at 100% rollout is not automatically safe to remove.
- **We take:** the health verdict for fully rolled-out flags is "review before removing", never automatic deletion. AST-based cleanup is stretch work at most.

## DevCycle
- The IDE extension and the CLI share one backend, and the CLI can also edit flags.
- **We take:** the same single `core` package; the CLI can toggle flags and manage local overrides.

## Flagsmith Code References (built in)
- It links flags to code in GitHub repositories, and you view the results in the dashboard.
- **Our angle:** DevKit runs locally, works with any git host, lives in the editor and CI, and adds health, environment diff, dependencies, local overrides and collision checks.

## Flagsmith Admin API notes (check against local Swagger at `/api/v1/docs/`)
- Auth uses an organisation API key: `Authorization: Api-Key <key>`.
- `GET /api/v1/projects/` lists projects.
- `GET /api/v1/projects/{id}/features/` lists features with `created_date`, `description` and `owners`.
- `POST /api/v1/projects/{id}/features/` creates a feature.
- `GET /api/v1/environments/?project={id}` lists environments, each with an `api_key`.
- `GET /api/v1/environments/{env_key}/featurestates/` returns per-environment `enabled`, `feature_state_value` and `feature`.
- `PATCH /api/v1/environments/{env_key}/featurestates/{id}/` toggles a flag.

## Study checks for feature 14 (run against self-hosted Flagsmith 2.295.2, Nov 28)

We tested each question against the local instance with the Flags and Admin APIs, then removed the test data.

| Question | Result | What it means for DevKit |
|---|---|---|
| Trait timing: are traits sent in `POST /identities/` applied to the flags returned by that same call? | **Yes.** A user identified with `layer_checkout=button` got the segment override in the same response. A trait set afterwards via `POST /traits/` applied on the next read. | Layer assignment can be a trait sent at identify time; no second round trip is needed. |
| Which wins: identity override or segment override? | **The identity override.** A segment override said OFF, the identity override said ON, and the user got ON. | QA identity overrides can silently put a user into two experiments, so the collision preview treats identity overrides as outside the layer guarantee. |
| Identity overrides on "locked" environments (`minimum_change_request_approvals: 1`) | On the open-source / free plan, the Admin API **still accepted** a `PATCH` to the base state (200, and the value changed), and identity overrides changed freely. | Change requests are not a safety net on OSS. DevKit's `toggle` asks for confirmation for `prod*` environments, and the PR guard runs in CI. |
| Audit log via API (for "changed by whom") | `GET /projects/{id}/audit/` returns an empty list. The free plan sets `audit_log_visibility_days = 0` (`organisations/models.py`, `audit/views.py`). | DevKit reads the audit log when available (SaaS or licensed instances) and otherwise falls back to flag owners and `@flag-owner`. |
| Segment overrides in feature-state listings | `/environments/{key}/featurestates/` **omits** segment overrides; `/features/featurestates/?environment={id}` includes them, along with identity overrides (which have `identity` set). | The snapshot uses the second endpoint to compute rollout %. |
