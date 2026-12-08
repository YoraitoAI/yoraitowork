# YoraitoWork isolation

**Rule:** the packaged YoraitoWork app must never read or write OpenWork's session database, server registry, engine config, provider auth, or MCP auth stores. The OpenWork build is unchanged.

## Path map

All paths are derived from the YoraitoWork Electron `userData` root.

| State | Environment | Path |
|---|---|---|
| Server registry/config | `OPENWORK_SERVER_CONFIG` | `<userData>/openwork/server.json` |
| Desktop env store | `OPENWORK_ENV_STORE` | `<userData>/openwork/env.json` |
| Server data | `OPENWORK_DATA_DIR` | `<userData>/openwork/data` |
| Runtime SQLite | derived from `OPENWORK_SERVER_CONFIG` | `<userData>/openwork/runtime.sqlite` |
| Desktop bootstrap | `OPENWORK_DESKTOP_BOOTSTRAP_PATH` | `<userData>/desktop-bootstrap.json` |
| Workspace registry | `OPENWORK_DESKTOP_WORKSPACE_STATE_PATH` | `<userData>/openwork-workspaces.json` |
| Server tokens/state | `OPENWORK_SERVER_TOKEN_STORE_PATH`, `OPENWORK_SERVER_STATE_PATH` | `<userData>/...` |
| UI-control discovery | `OPENWORK_UI_CONTROL_DISCOVERY` | `<userData>/openwork-ui-control.json` |
| OpenCode v1/v2 DB | `OPENCODE_DB` | `<userData>/opencode/data/opencode.db` |
| OpenCode config | `OPENCODE_CONFIG_DIR`, `XDG_CONFIG_HOME` | `<userData>/opencode/config`, `<userData>/xdg/config` |
| OpenCode data/cache/state | `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` | `<userData>/xdg/{data,cache,state}` |
| Finance recipes | `YORAITO_RECIPE_DIR` | `<userData>/recipes` |

`apps/desktop/electron/yoraito-isolation.mjs` owns the mapping. `main.mjs` applies it only when `DESKTOP_DISTRIBUTION.flavor === "yoraito"`.

## Local-only network

YoraitoWork sets `OPENCODE_DISABLE_MODELS_FETCH`, `OPENCODE_DISABLE_SHARE`, `OPENCODE_DISABLE_AUTOUPDATE`, and `OPENCODE_DISABLE_LSP_DOWNLOAD`, plus `OPENWORK_AUTOMATION_RUNNER=off`. The packaged smoke fails if the app or its engine opens a non-loopback TCP connection.

## Separate engine, not a shared service

YoraitoWork starts its own managed OpenCode server as a child of its own embedded OpenWork server. It does not connect to the OpenWork desktop engine or reuse its port. Sharing the OpenCode **binary** is fine; sharing the process, port, DB, auth, or config is not.

- v1 engine spawn: `apps/server/src/cli.ts`, `apps/server/src/embedded.ts` set `OPENCODE_DB` and `XDG_CONFIG_HOME` under `engineStateDir`.
- v2 engine: `apps/server/src/managed-opencode-v2.ts` already uses `rootDir/opencode.db` and its own `configDir`.
- Server-level OpenCode paths now use `globalOpencodeConfigDir({ env: process.env })`:
  - `apps/server/src/server.ts` MCP auth store
  - `apps/server/src/commands.ts`
  - `apps/server/src/plugins.ts`
  - `apps/server/src/skills.ts` (OpenWork skills folder)
- `opencode-v2-local-auth.ts` reads the first `XDG_DATA_HOME/opencode` candidate, which is isolated.

## Fail-closed guard

`apps/server/src/yoraito-isolation-guard.ts` runs before the managed engine starts. For `flavor: yoraito` it refuses to start unless:

- `OPENWORK_ELECTRON_USERDATA` is absolute
- server config, env store, data dir, OpenCode DB, OpenCode config, and XDG config are all absolute and under that root
- the OpenCode DB is not a shared `.local/share/opencode` / `.config/openwork` path

OpenWork builds are unaffected. Tests: `apps/server/test/yoraito-isolation-guard.test.ts`.

## What is intentionally not isolated

- User workspaces (the folders someone chooses).
- OS keychain/credentials for providers (should move to Yoraito-owned entries).
- User-level Claude/Agents skills (`~/.claude/skills`, `~/.agents/skills`) are currently discovered by the skills UI. They are external inputs, not session storage. Decide later whether YoraitoWork should hide them.
- Installed OpenWork itself.

## Verification without launching

```bash
node apps/desktop/test/yoraito-isolation.test.mjs
pnpm --filter @openwork/app typecheck
pnpm --filter openwork-server typecheck
pnpm --filter @openwork/app test:finance
```

The unit test asserts every isolation path is absolute, under `<userData>`, and does not contain `/.config/openwork`, `/.local/share/opencode`, `/.config/opencode`, or `/.openwork`.

Current status: isolation env is implemented, the desktop/server typecheck passes, and the packaged app builds and signs with the isolation code. Per instruction, I have not launched the app to perform the runtime file-write check.

## Runtime evidence (2026-10-31)

Controlled run with a temp root (`/tmp/yoraito-iso-run3`), mock keychain, and test-only dialog suppression:

| Check | Result |
|---|---|
| App user data | `/tmp/yoraito-iso-run3` |
| Server runtime DB | `/tmp/yoraito-iso-run3/openwork/runtime.sqlite` |
| Engine v1 DB | `/tmp/yoraito-iso-run3/openwork/opencode-v1/state/opencode.db` |
| Engine v2 DB | `/tmp/yoraito-iso-run3/openwork/opencode-v2/state/opencode.db` |
| v1 env | `OPENCODE_DB=/tmp/.../opencode-v1/state/opencode.db`, `XDG_CONFIG_HOME=/tmp/.../opencode-v1/state/xdg-config` |
| v2 env | `OPENCODE_DB=/tmp/.../opencode-v2/state/opencode.db`, `OPENCODE_CONFIG_DIR=/tmp/.../opencode-v2/state/instances/.../config` |
| Shared DB handle from app/engines | none |
| Shared runtime handle | held only by the installed OpenWork PID, not YoraitoWork |

The isolated OpenCode DBs and server runtime were created under the temp root. `lsof` on the YoraitoWork app, helpers, v1 engine, and v2 engine showed no handles on `~/.local/share/opencode/opencode.db` or `~/.config/openwork`.

## Still to prove

- A signed/installed YoraitoWork profile with a real keychain (not the mock test keychain) and a full session/model call.
- Migration of an existing OpenWork profile is explicitly refused or offered as an import, never silent.
- Update feed independence.

## Tools the model cannot use, or must ask for (YoraitoWork build)

Tested against the installed build with a hosted model, 2026-11-06:

- **OpenWork Cloud tools** (`drive_pull_file`, `drive_push_file`, `drive_upload_file`, the Gmail and Outlook draft tools, the capability gateway) are hidden from the agent, and OpenWork Cloud MCP servers (`*.openworklabs.com`) are not registered. There is no cloud login in this build, so these could only fail or, worse, try to move a local file toward the cloud.
- **Web tools** (`webfetch`, `websearch`, `codesearch`) are available, as in OpenWork, but each use asks for approval first, showing the URL or the search. `webfetch` fetches any URL the model names, so data from a document can leave the computer inside a URL (a live test sent `?note=cash-balance-123456` to a public site); the approval prompt is where a person sees that and decides. Rejecting stops the call. The rule is passed to the engine as inline config, so a workspace's own `opencode.json` that says `"permission": "allow"` cannot turn the question off. To skip the question, start the app with `YORAITO_ALLOW_WEB=1`.
- **Journal approval** (`finance.journal.approve`) is not offered to the model. Humans approve in the app; scripted runs that play the reviewer opt in with `YORAITO_EXTRA_TOOLS=finance.journal.approve`.

## What is deliberately not restricted

YoraitoWork keeps OpenWork's capabilities. Decision (2026-11-07): the agent's shell and browser tools, and the cloud model providers it can use, keep their internet access. Local-only here means the app's own windows and the OpenWork Cloud control plane are closed off and web tools ask first; it is not a network sandbox, and the shell and browser tools are not behind a host allowlist. Accounting work gets its guarantees from repeatable, auditable flows (write-once snapshots, recorded sources, frozen steps, shape checks), not from removing tools.

## No product analytics

YoraitoWork keeps the renderer's upstream analytics code but never initializes it:

- `isAnalyticsEnabled()` and `flushAnalytics()` return early when the distribution is `yoraito`.
- The packaged build compiles the PostHog key out (`VITE_OPENWORK_POSTHOG_KEY=`).
- Settings > Privacy hides the analytics toggle.
- The free-Auto analytics bridge reports `off` regardless of the stored preference.
- The desktop Sentry config is only active when a DSN is injected; YoraitoWork builds do not inject one.

The local inspector still records analytics event names locally for evals. Nothing is sent to PostHog,
Sentry or OpenWork.
