# What the YoraitoWork fork removes, restricts or changes

This page lists, in one place, everything this fork takes away from OpenWork or changes for everyone, with the reason,
the condition that turns it on and whether anyone can turn it back off. The fork's aim is to add a finance product
without losing what OpenWork can do, so a removal that is not listed here is a bug in this page.

**How this page was made.** It comes from a code review on 2026-11-11 against the OpenWork base recorded in
[`UPSTREAM.md`](UPSTREAM.md) (`different-ai/openwork`, `dev`, commit `d20f530`). The reviewers read the code; they did not run
it. File names are given, line numbers are not, because they drift. The code is the source of truth.

**Rule for changes.** A pull request that removes, hides or restricts something, or changes behaviour for plain OpenWork,
adds a row here in the same pull request.

The two switches used below: `isYoraitoDistribution()` in `apps/app/src/app/lib/distribution.ts` (screens) and
`isYoraitoBuild()` in `apps/server/src/yoraito-local-only.ts` (engine and tools). Both are true only in the YoraitoWork build.

## 1. Removed outright

| What | Where | Why | Can it be turned back on? | Documented |
|---|---|---|---|---|
| The whole `ee/` tree: OpenWork Den, the MCP gateway, the organization control plane (about 2,690 files in the base) | Removed in commit `4d61b980e`; `scripts/check-no-ee.mjs` fails the build if it returns | It is not under the MIT licence | No. Take it again from upstream under its own licence | `UPSTREAM.md`, `docs/yoraito/AGENTS.md` |
| Root scripts for Den, the Warden review, SDK generation and API contracts; the `@openwork-ee/telemetry-contracts` dependency (now a local contracts file) | root `package.json`, `apps/app/package.json` | They depend on `ee/` | No | This page |

## 2. Hidden or blocked in the YoraitoWork build only

Plain OpenWork is unchanged by every row in this section.

| What | Where | Switch | Opt-out | Documented |
|---|---|---|---|---|
| OpenWork Cloud MCP entries are dropped (hosts under `openworklabs.com`) | `apps/server/src/yoraito-local-only.ts`, `openwork-runtime-config.ts`, `server.ts` | `isYoraitoBuild()` | **None** (the code says there is no flag) | `ISOLATION.md` |
| Eleven cloud tools are denied to the model: the Drive tools, `openwork_gmail_draft`, `openwork_outlook_draft`, `gmail_create_draft_with_attachments`, `openwork_gateway`, `search_capabilities`, `execute_capability` | the same files, plus `managed-opencode-v2.ts` | `isYoraitoBuild()` | **None** | `ISOLATION.md`, "Tools the model cannot use" |
| Web tools (`webfetch`, `websearch`, `codesearch`) ask first instead of being denied | `yoraito-local-only.ts` | `isYoraitoBuild()` | `YORAITO_ALLOW_WEB=1` skips the question | `ISOLATION.md` |
| Cloud sign-in, the cloud account card, the organization server settings, feedback links, cloud prompts in the Library and the command palette | several files under `apps/app/src/react-app` | `isYoraitoDistribution()` | **None** | Code comments only |
| Favicons are not loaded | `apps/app/src/lib/favicon.ts`, `components/ui/source.tsx` | `isYoraitoDistribution()` | None in the screens; the network block has its own switch | Code comments |
| The app's own windows cannot reach the internet: only `file:`, `data:`, `blob:`, `devtools:`, `about:`, `chrome:`, `openwork:`, `yoraitowork:` and loopback addresses are allowed | `apps/desktop/electron/yoraito-network-policy.mjs`, installed in `main.mjs` on the default session | the YoraitoWork flavor | `YORAITO_ALLOW_NETWORK=1`, meant for debugging | `ISOLATION.md` (does not name the variable) |
| The small-model profile hides 18 built-in tools (shell, file edit, read, search, web, task, skill and others) | `apps/server/src/yoraito-small-model-profile.ts` | YoraitoWork build **and** `YORAITO_SMALL_MODEL_PROFILE=1` | **Off by default**; opt in only | `LOCAL-MODEL-INSTALL.md` |

### What local-only does not restrict

Local-only is not a network sandbox. The shell and browser tools, cloud model providers and custom MCP servers keep their own
network access. Only entries pointing at `openworklabs.com` are dropped from the MCP list; every other entry is kept. See
`ISOLATION.md`, "What is deliberately not restricted".

## 3. Changes that also reach plain OpenWork

These edit existing OpenWork files without a switch, or with only part of the change behind one. They are listed so each one
can be gated, accepted or moved out of the core on purpose. Several came from this fork's own recent pull requests.

| Change | Where | What plain OpenWork sees | Status |
|---|---|---|---|
| Branding and fonts | `apps/app/index.html`, `src/app/index.css`, `brand-theme.tsx` | Yoraito name and logo; Inter and Plex Mono instead of Geist; body text 14px | To review |
| Flows page and finance suggestion cards | `app-sidebar.tsx`, `session-route.tsx`, `session-empty-hero.tsx`, `task-suggestions.tsx` | A Flows entry and finance starter cards for everyone | To review |
| Two Advanced settings switches ("Adding files", "Flows page") | `advanced-view-sections.tsx` | Both switches are always shown; their defaults are off outside the YoraitoWork build | To review |
| A picked file is sent to the assistant as its path | `apps/app/src/app/lib/opencode-v2-adapter.ts` | A bug fix: before, a picked text file was dropped without a word | Accepted (fix) |
| Model availability reads "pending" while the catalog is still loading | `model-availability.ts` | A real "model missing" message can appear a moment later | Accepted (fix) |
| About 40 finance commands in the desktop main process; the bundled finance MCP server and DuckDB runtime in every package | `apps/desktop/electron/main.mjs`, `runtime.mjs`, `electron-builder.base.yml`, `apps/server/src/builtin-finance-mcp.ts` | The finance MCP is added whenever its server file exists, and `runtime.mjs` sets that for every flavor. Whether a plain OpenWork package ends up with it was **not determined** | To review |
| The desktop build always builds the finance MCP, which needs `bun` | `apps/desktop/scripts/electron-build.mjs` | A build without `bun` fails | To review |
| The OpenCode download uses `curl` with a retry and a GitHub API fallback on every platform | `apps/desktop/scripts/prepare-sidecar.mjs` | One directory creation was dropped on macOS and Linux; not checked elsewhere | To review |
| The config directory comes from `globalOpencodeConfigDir` instead of `~/.config/opencode` in four server files | `commands.ts`, `plugins.ts`, `skills.ts`, `server.ts` | Different only when `XDG_CONFIG_HOME` is set; not confirmed | To review |
| Zip limits raised: 24 MiB per entry (was 2) and 96 MiB total (was 10), with a fallback reader | `packages/workbook/src/ooxml-package.ts` | Weaker bound against zip bombs | To review |
| Five extra HTML pages in the production build (brand, calc, bank-rec, pilot, copilot) | `apps/app/vite.config.ts` | Extra pages ship | To review |
| Demonstration targets limited to `http` and `https` pages | `packages/computer-use/browser-demonstration.mjs` | A narrower recorder | To review |

## 4. Flow guardrails (new flows only)

When a flow is drafted or frozen, `validateNewFlow` in `apps/app/src/finance/flows/runner.ts` refuses it with the exact reason if:

- a write step has no approval gate
- a step reads a heading row by guessing (`headerRow: "auto"`)
- a `data.ingest` source has no table name
- a loaded table has no `data.contract` check
- a step's input does not match its operation's schema (values filled in at run time are skipped)
- a snapshot id is written into a step
- a table name, or a table named in SQL, has a year and month in it

Flows frozen earlier keep running; the rules apply when a flow is written or rewritten. **There is no override today.** The three
rules most likely to refuse a legitimate flow are the snapshot id and the two period-name rules (for example a pinned reference
snapshot, or a prior-year comparison table). A proposal for an explicit, audited `exceptions` list on the flow, limited to those
three rules, is in progress. Nothing is corrected silently: a flow with no exception is refused with the exact error.
