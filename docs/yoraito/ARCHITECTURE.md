# YoraitoWork architecture

**Status:** design review, not a release. The isolation guard is implemented; runtime file-write proof is still pending.

## 1. Product boundary

YoraitoWork is a separately identified desktop app built from the OpenWork MIT core. It is not the installed OpenWork app, not a Den client, and not an `ee/` consumer.

```text
YoraitoWork.app (Electron main)
├── embedded OpenWork server (in-process)
│   ├── server registry, runtime DB, env store   (userData/openwork)
│   └── managed OpenCode child                   (own process, own port)
│       └── yoraito-finance MCP child             (own process)
└── renderer (app-dist, file://)
```

The OpenCode **binary** may be shared. The process, port, database, config, auth, and MCP state may not.

## 2. State ownership

| State | Owner | Path |
|---|---|---|
| Desktop window/session cache | Electron | `<userData>` |
| Server config | OpenWork server | `<userData>/openwork/server.json` |
| Server env store | OpenWork server | `<userData>/openwork/env.json` |
| Runtime SQLite | OpenWork server | `<userData>/openwork/runtime.sqlite` |
| Server tokens/state | Electron/server | `<userData>/openwork-server-*.json` |
| Workspace registry | Electron | `<userData>/openwork-workspaces.json` |
| Desktop bootstrap | Electron | `<userData>/desktop-bootstrap.json` |
| OpenCode v1/v2 DB | OpenCode | `<userData>/opencode/data/opencode.db` or engine state dir |
| OpenCode config | OpenCode | `<userData>/opencode/config` + XDG config |
| OpenCode data/cache/state | OpenCode | `<userData>/xdg/*` |
| Recipes | Finance sidecar | `<userData>/recipes` |
| Logs | App/server | `<userData>/logs` |
| Workspace files | User-chosen folder | outside app state |

`apps/desktop/electron/yoraito-isolation.mjs` is the single mapping. `main.mjs` applies it only for `flavor: yoraito`.

## 3. Startup sequence

1. Electron resolves its own `com.yoraito.work` user data root.
2. For `yoraito`, it applies isolation env before any server or engine module reads paths.
3. Embedded OpenWork server starts with its own config/runtime DB.
4. Server starts its own managed OpenCode child with `OPENCODE_DB` and `XDG_CONFIG_HOME` under the app root.
5. Engine loads the built-in finance MCP sidecar from `Resources/finance-mcp`.
6. Renderer talks only to this app’s server/engine.

`apps/server/src/yoraito-isolation-guard.ts` fails closed before server/engine startup if any required path escapes the app root or points at shared OpenWork state.

## 4. Auth and connectors

- **No OpenWork Cloud login** in the Yoraito distribution.
- Sidebar/account footer: Local · This computer.
- Cloud settings tab, cloud command, hosted-model promo, and cloud header sign-in are hidden.
- Google/Microsoft/QuickBooks access is per-connector.
- Finance read connectors use `YORAITO_GOOGLE_*` / `YORAITO_MICROSOFT_*` env credentials; they do not call Den or `ee/`.
- QuickBooks uses `YORAITO_QB_*`; credentials never enter tool arguments.
- Provider/model auth belongs to the app’s own OpenCode config/data roots.

**Open gap:** provider keys and connector tokens should move to an app-owned keychain entry, not only env files.

## 5. Trust rail

- Numbers come from deterministic code/SQL.
- Journal writes: propose → approve (four-eyes) → commit/post → read-back → receipt → reversal.
- QuickBooks post is tested against a fake server; real sandbox posting is pending.
- Recipes: frozen hash, cached/plan replay, drift pause, missing-input pause, read-only enforcement.
- Evidence: tool, inputs, result hash, period/entity.

## 6. Known risks / decisions

1. **Runtime isolation is proven in test mode** with a temp root and mock keychain. A real-profile run with the OS keychain is still pending.
2. **Update feed** is disabled for YoraitoWork (`updatesDisabled`, `publish: null`); no `app-update.yml` is emitted. A future signed release needs its own feed.
3. **Global skills** in `~/.claude/skills` and `~/.agents/skills` are still discovered. They are external user inputs, not session storage; decide whether YoraitoWork should hide them.
4. **Cloud UI entry points** in Dashboard, Automations, and Calendar now show local-only empty states in the Yoraito distribution; the OpenWork build keeps its sign-in flow.
5. **`ee/` must stay removed.** Upstream sync must exclude/delete it; CI/`check-no-ee` enforces this.
6. **No hand-patching installed apps.** Build only with electron-builder and the YoraitoWork identity.

## 7. Current implementation status

| Area | Status |
|---|---|
| Brand, shell, evidence card | Built |
| 34 finance tools / MCP sidecar | Built |
| Recipes/replay, approvals, journal local + fake QBO | Built and tested |
| Email/drive read connectors | Built, fake-server tested |
| Isolation env + fail-closed guard | Built, unit-tested |
| Packaged app build/sign | Built, Apple Development signature |
| Runtime isolation proof | **Passed in controlled test** (temp root; v1 + v2 DBs under root; no shared handles) |
| Cloud login removed from main + secondary pages | Built |
| Hosted engine network disabled | Models fetch, share, auto-update, LSP download, automation runner; packaged smoke asserts zero non-loopback connections |
| Local model | **Passed**: Ollama `qwen2.5:3b` called the packaged working-capital tool through OpenCode |
| MCP tool names | Portable `[A-Za-z0-9_-]` projection; UI maps back to dotted registry names |
| OpenWork update feed disabled | Built |
| First-run workspace | **Passed**: fresh profile provisioned `~/YoraitoWork` and opened chat-first UI |
| Cloud pages in Yoraito | Local-only empty states |
| OpenWork update feed | Disabled |
| Real sandbox/client data | **Pending** |

## 8. Change discipline

- No integration edit without a base-code note: files, call path, licence, auth/token source, read/write scopes, test double, non-copied parts.
- No `ee/` imports, copies, or endpoints.
- No shortcuts by copying/patching installed apps.
- Every change: typecheck, focused tests, build, and (where relevant) a controlled runtime test.

## Evidence pack integrity

An evidence pack (JSON or ZIP) proves a run in three layers, checked offline by `apps/app/scripts/verify-evidence.mjs`:

1. **Hash chain.** Every ledger event hashes the one before it and records who acted (`actor`), so editing, deleting or reordering an event is caught.
2. **Ledger binding.** The run manifest pins the ledger as it stood when the run ended (event count and last hash), and the run's closing event carries the manifest hash. Cutting events off the end, emptying the ledger, or editing an event and re-hashing the chain is caught.
3. **Signature.** The pack is signed with an Ed25519 key made on first export (`finance/pack-signing.key`, private, mode 0600; the public key travels in the pack). The signature covers the run, the manifest hash, the ledger pin and the closing event. A forger who rewrites the manifest and the whole chain cannot sign it as you.

A signature alone shows the pack is internally consistent and was signed by *some* key. To show it was signed by *your* install, give the verifier the key's fingerprint through another channel:

```
node verify-evidence.mjs pack.zip --trusted-key <32-hex key id>      # or a pack-signing.pub file
```

With `--trusted-key`, an unsigned pack, or one signed by any other key, fails. Packs made before signing existed still verify and report `signed: false`. Losing the private key does not invalidate old packs; it only means new packs get a new key, so record each key's fingerprint when it is created.
