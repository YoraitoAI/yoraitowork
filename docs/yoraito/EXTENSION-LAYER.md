# Keeping the finance product in a thin layer

The fork's aim is to add a finance product to OpenWork without patching OpenWork so much that it loses what it could do, and
without every upstream sync turning into a merge fight. This page records where the finance code lives today, which OpenWork
extension points exist, what could move behind them, and how to stay in sync.

**Basis.** A read of the code and of `git diff refs/openwork-base HEAD` on 2026-11-11, where `refs/openwork-base` is the OpenWork
commit recorded in [`UPSTREAM.md`](UPSTREAM.md) (`d20f530`). Nothing was run. The list of existing OpenWork files the fork edited is in
[`core-files.txt`](core-files.txt). A companion page, `SUBTRACTIONS.md`, lists what the fork removes, restricts or changes for everyone.

## Extension points OpenWork already offers

| Point | What it can do | Where | Example already in the repo |
|---|---|---|---|
| OpenCode v2 plugins | Hook tools, providers, permissions and prompts | `apps/server/src/opencode-plugins/*.ts`, list built in `managed-opencode-v2.ts` | `openwork-agent-permissions-v2.ts`, `openwork-spreadsheets.ts` |
| MCP servers | Add tools without touching the engine | `runtimeMcpMap` in `openwork-runtime-config.ts` | `apps/app/src/finance/mcp/server.ts`, merged by `builtin-finance-mcp.ts` |
| Skills and commands | Prompt-level behaviour from workspace files | `apps/server/src/skills.ts`, `commands.ts` | Not checked whether finance uses them |
| Extension manifest | Contributions, resources, enablement | `apps/app/src/app/extensions.ts`, `settings/extension-registry.tsx` | `openai-image-extension.ts`; looks settings-oriented, not checked for pages or routes |
| Feature registry | One declared flag per feature | `packages/features/src/registry.ts` | The fork's own switches are local preferences, not registry entries |
| Settings section list | The list of Advanced sections | `settings/advanced-sections.ts` | Not used by the fork, which edited `advanced-view-sections.tsx` |
| Desktop IPC contract | Typed command handlers | `packages/types/src/desktop-ipc.ts`, handlers in `main.mjs` | The `finance*` commands (a hand-edited list, not a registry) |
| Distribution switch | Flavor flag | `apps/app/src/app/lib/distribution.ts`, `desktop-distribution.mjs` | `isYoraitoDistribution()` |
| Desktop restrictions | Per-workspace policy | `useDesktopRestriction(...)` | `allowControlSettings` |
| Packaging resources | Extra files in the package | `electron-builder.base.yml` | The finance MCP resources |

There is no sidebar or route registry and no brand package. `packages/brand` is listed in `UPSTREAM.md` but does not exist.

## Where the core edits are, and what could avoid them

| Group | Files | Need | Without editing core? | Effort |
|---|---|---|---|---|
| Server runtime config | `openwork-runtime-config.ts`, `runtime-opencode-config-store.ts`, `managed-opencode-v2.ts`, `embedded.ts`, `server.ts`, `cli.ts` | Finance MCP, local-only, tool deny | Partly: one `extraMcp` and `extraToolPolicy` hook would turn about 25 lines into 2 | M |
| Server config directory | `commands.ts`, `plugins.ts`, `skills.ts` | Isolated config directory | No, but tiny; offer it upstream | S |
| Electron main and runtime | `main.mjs` (137 lines added, 74 mention finance), `runtime.mjs`, `desktop-ipc.ts` | About 40 finance commands, scheduler, isolation | Yes: move them into one finance module that exports a handler map, with one spread in core | M |
| Session route, sidebar, empty screen | `session-route.tsx`, `app-sidebar.tsx`, `session-empty-hero.tsx`, `task-suggestions.tsx`, `message-list.tsx` and others | Flows page, capture, starter cards | Not without a seam: a small shell-extension registry (nav item, page, suggestion cards) | L |
| Settings | `advanced-view-sections.tsx`, `advanced-view.tsx`, `feature-flags-preferences.ts`, `general-view.tsx`, `mcp-view.tsx`, `ai-view.tsx`, `cloud-providers-view.tsx`, `account-status-menu.tsx` | Switches, hiding cloud | The switches could use the sections list and the feature registry; hiding cloud stays a gate | M |
| Composer and prompt adapter | `composer.tsx`, `opencode-v2-adapter.ts`, `model-availability.ts`, native-dictation hooks | File picker, picked-file path, pending catalog | These are bug fixes: offer them upstream | S |
| Packaging | `electron-builder.base.yml`, `electron-build.mjs`, `prepare-sidecar.mjs`, `apps/desktop/package.json` | Bundle the finance MCP and DuckDB; download retry | A finance builder fragment gated on the flavor; the sidecar change is unrelated, so upstream it | M |
| Brand and CSS | `index.html`, `index.css`, `brand-theme.tsx`, `favicon.ts`, `source.tsx`, `analytics.ts`, `den.ts`, `enterprise-activation.ts` | Name, fonts, no network | Fonts and tokens through one CSS override file; the rest are gates | M |
| Package and workspace metadata | root and app `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, `computer-use`, `workbook` | Dependencies, aliases, `ee/` removal, zip limits | No: permanent patches. The zip limits need a gate or an upstream option | S |

## What already lives in the thin layer

- **App:** `apps/app/src/finance/` (actor, analysis, approvals, bank-rec, calc, capture, connectors, copilot, decisions, flows, journal, local-model, mcp, operations, recipes, tools), `react-app/domains/finance-flows/`, `components/tools/finance-evidence.tsx`, `components/chat/finance-quick-start.tsx`.
- **Desktop:** `finance-actor.mjs`, `finance-browser-demo.mjs`, `finance-client-context.mjs`, `finance-clients.mjs`, `finance-connectors.mjs`, `finance-oauth*.mjs`, `finance-workbench.mjs`, `flow-scheduler.mjs`, `yoraito-isolation.mjs`, `yoraito-network-policy.mjs`.
- **Server:** `builtin-finance-mcp.ts`, `yoraito-local-only.ts`, `yoraito-isolation-guard.ts`, `yoraito-small-model-profile.ts`.
- **Doc drift:** `UPSTREAM.md` lists `packages/{flows,ledger,...}` as the product layer. None of them exist; the finance code sits inside `apps/app/src/finance` and ships with the app.

Where it leaks into core, by number of finance mentions: `main.mjs` 74, `desktop-ipc.ts` 37, `runtime.mjs` 34, `session-route.tsx` 19, `apps/app/package.json` 10. In all, 38 core files mention Yoraito.

## Staged plan

- **Stage 0 (under way).** Merge `SUBTRACTIONS.md`. Gate the rows it marks "to review". Add the CI check below.
- **Stage 1 (cheap).** Move the IPC handlers and their types out of `main.mjs` and `desktop-ipc.ts` into one finance module. Move the Advanced switches onto the sections list. Move the CSS tokens into an override file. Split finance packaging into a builder fragment. Register the finance flags in the feature registry. Gate or upstream the zip limits and the sidecar change.
- **Stage 2 (small seams to offer upstream).** A shell-extension registry (navigation items, pages, suggestion cards, a page-open hook for `session-route.tsx`); a server `extraMcp` and `extraToolPolicy` hook; plugin-based IPC registration in Electron main. Send the bug fixes (composer, prompt adapter, model availability, sidecar download) upstream as their own pull requests.
- **Stage 3 (permanent patches, documented).** The cloud-hiding gates, the `ee/` removal, root and app `package.json` and `vite.config.ts`, the config-directory change, and the branding in `index.html`.

## Staying in sync with OpenWork

- Merge OpenWork `dev` every two weeks and before each release, on a `sync/upstream` branch. Log each sync in `UPSTREAM.md` (last recorded commit: `d20f530`) and advance the base reference after each merge.
- Conflict hotspots, most likely first: `main.mjs`, `session-route.tsx`, `desktop-ipc.ts`, `runtime.mjs`, `openwork-runtime-config.ts`, `advanced-view-sections.tsx`, `apps/app/package.json`, `session-empty-hero.tsx`.
- Proposed CI check (not built yet): `scripts/check-core-edits.mjs`, modelled on `scripts/check-no-ee.mjs`. It compares against the base using `core-files.txt` and fails a pull request that changes an OpenWork file outside that list, or grows a listed file's diff, without adding or changing a row in `SUBTRACTIONS.md`.

## Not verified

The app, the builds and the tests were not run. The skills and commands code was not read, so it is not known whether finance could use it. It is not known whether the extension manifest can add pages or routes. Whether a plain OpenWork package ends up with the finance MCP is undetermined. Effort ratings are estimates, and `refs/openwork-base` is taken to equal upstream `d20f530`.
