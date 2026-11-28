# Agent test list

Things to check in the end-of-build test session. Add to this as features land.

## Setup
- [ ] `pnpm bootstrap` brings up self-hosted Flagsmith and seeds it

## Plans and approval (core)
- [ ] A plan applied against live self-hosted Flagsmith toggles the flag (check the dashboard)
- [ ] `segment_override` action creates a feature-segment + override on self-hosted (endpoint shapes `/features/feature-segments/`, `/features/featurestates/` unverified live)
- [ ] `create_flag` with `enableIn: ["development"]` ends up on in development only
- [ ] Identity lookup `/environments/{key}/identities/?q=` and traits endpoint work on self-hosted
