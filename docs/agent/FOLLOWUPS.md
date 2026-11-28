# Agent follow-ups

Things to pick up after the MCP agent plan is done.

## `@flagsmith` chat participant in VS Code

A chat participant (VS Code Chat API) so people can type `@flagsmith clean up stale flags`
in the Copilot chat panel. It would reuse the same MCP tools and the same plan/approve
flow, and show approve/reject buttons inline in the chat.

Open questions:
- Needs the VS Code Language Model API (Copilot). What happens for users without Copilot?
- Slash commands to expose (`/stale`, `/why`, `/rollout`, `/cleanup`?).
- Whether it replaces or sits next to the plain MCP registration.
