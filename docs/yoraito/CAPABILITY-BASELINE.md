# Capability Baseline — Do Not Regress

This is the contract between Yoraito and OpenWork. Every item below must remain available and working. We add finance capabilities; we do not remove these.

## How to use this file

- Every slice runs the capability regression checklist.
- A failing item blocks the slice.
- Removing or disabling an item requires an ADR, written approval, a migration path, and a release note.
- If a finance change conflicts with a capability, wrap it, flag it, or add a new route; do not delete the old one.

## Baseline

### Chat and sessions

- [ ] Create a session and send a prompt.
- [ ] Stream a response and render tool calls.
- [ ] Stop a running turn.
- [ ] Revert, fork, and archive a session.
- [ ] Session history survives restart.
- [ ] Permission and question prompts work.

### Workspaces and files

- [ ] Create/open a workspace.
- [ ] Read, write, rename, delete files.
- [ ] File tree, artifacts, and file previews.
- [ ] Terminal (desktop) and command execution.
- [ ] Authorized folders and permissions.

### Browser and computer

- [ ] Open a browser tab; navigate, click, fill, extract.
- [ ] Browser tabs remain owned by their conversation.
- [ ] Computer use (where enabled) reaches the desktop.
- [ ] Browser/computer actions are recorded and permissioned.

### Skills, plugins, MCP

- [ ] Install/enable/disable a skill.
- [ ] Install/enable/disable a plugin.
- [ ] Add an MCP server; list tools; call a tool.
- [ ] Provider auth and model picker.
- [ ] Local OpenAI-compatible provider works.

### Automations

- [ ] Create a scheduled automation.
- [ ] Run it manually.
- [ ] See run history and cancel a run.

### Surfaces

- [ ] Desktop app launches and updates.
- [ ] Web app builds and serves.
- [ ] Self-hosted server starts and exposes the API.
- [ ] CLI/remote clients still connect.
- [ ] Settings, permissions, approvals, audit, diagnostics.

### Data and safety

- [ ] Existing workspaces/settings survive an upgrade.
- [ ] No silent cloud fallback.
- [ ] No silent deletion; destructive actions require confirmation.
- [ ] Audit entries still readable.

## Regression evidence

For each slice, record:

| Item | Result | Evidence |
|---|---|---|
| Unit tests | pass/fail | command + output |
| E2E | pass/fail | spec + video/trace |
| Capability checklist | pass/fail | checklist + notes |
| Upgrade/migration | pass/fail | before/after |
| Performance | within budget | numbers |

## Current gaps

These are known gaps in the baseline, not permission to remove anything:

- Playwright desktop recording is not yet wired; use web/headless until it is.
- The local model installer is specified but not built.
- Finance connectors are not built; no capability exists to remove yet.

Update this file when a new baseline capability is added.
