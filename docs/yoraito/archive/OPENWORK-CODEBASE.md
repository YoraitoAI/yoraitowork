# OpenWork — Full Codebase Documentation

| | |
|---|---|
| Repository | `https://github.com/different-ai/openwork` |
| Default branch | `dev` |
| Commit documented | `d20f530` — *fix(app): static i18n keys for the remote task row (#6769)* |
| Clone | `./openwork` (shallow, depth 1) |
| Size | ~442 MB, 6,423 tracked files, ~4,281 TypeScript/TSX files |
| Runtime baseline | Node `>=24.22.1 <25`, pnpm `11.4.0`, React `19.2.8`, Electron `43.x` |
| Licence | MIT everywhere except `ee/**` (OpenWork EE License, source-available) |

OpenWork is a free, open-source desktop app (macOS, Windows, Linux) for doing work
with AI agents on your own files — an open-source alternative to Claude Cowork and
Codex. It is built on **OpenCode** (v1 and v2 engines) and can run any model from
50+ providers. Files stay local; cloud is optional.

---

## Table of contents

1. [What lives in this repo](#1-what-lives-in-this-repo)
2. [Runtime architecture](#2-runtime-architecture)
3. [Monorepo map](#3-monorepo-map)
4. [End-to-end flows](#4-end-to-end-flows)
5. [`apps/app` — the shared UI](#5-appsapp--the-shared-ui)
6. [`apps/desktop` — Electron shell](#6-appsdesktop--electron-shell)
7. [`apps/server` — openwork-server](#7-appsserver--openwork-server)
8. [`apps/review` — evidence viewer](#8-appsreview--evidence-viewer)
9. [`packages/*` — shared libraries](#9-packages--shared-libraries)
10. [`ee/` — the enterprise control plane](#10-ee--the-enterprise-control-plane)
11. [Data model](#11-data-model)
12. [API and MCP surfaces](#12-api-and-mcp-surfaces)
13. [Infrastructure, packaging, release](#13-infrastructure-packaging-release)
14. [Testing, evals, worlds, scenarios](#14-testing-evals-worlds-scenarios)
15. [Tooling and scripts](#15-tooling-and-scripts)
16. [Engineering conventions and hard rules](#16-engineering-conventions-and-hard-rules)
17. [Documentation index](#17-documentation-index)
18. [Glossary](#18-glossary)
19. [Where to start reading](#19-where-to-start-reading)
20. [Notable gaps and risks](#20-notable-gaps-and-risks)

---

## 1. What lives in this repo

Three products share one pnpm monorepo:

| Product | Code | What it is |
|---|---|---|
| **Desktop app** | `apps/`, `packages/` | Local-first agent workspace: chat over files, skills, browser automation, scheduled automations, Anthropic-compatible plugins, computer use. Electron shell + React UI + a filesystem-backed server + bundled OpenCode engines. |
| **OpenWork MCP gateway** | `ee/apps/den-api` (`/mcp`, `/mcp/agent`, `/mcp/admin`) | One URL (`api.openworklabs.com/mcp/agent`) that brings org-assigned skills, plugins and connections (Google Workspace, Microsoft 365, MCP servers) into Codex, Claude Code, Cursor or any MCP client through two tools: `search_capabilities` and `execute_capability`. |
| **OpenWork Den** | `ee/apps/den-*`, `ee/packages/*` | Org control plane: provision inference, manage teams and access, set desktop policies, publish skills/plugins through marketplaces, run automations, Workbot, audit, billing. |

The desktop app consumes OpenWork server surfaces (self-hosted or hosted) rather
than inventing parallel behaviour. Anything OpenCode can do is available in
OpenWork, even before a dedicated UI exists.

### Top-level layout

```
openwork/
├── apps/            app (React UI) · desktop (Electron) · server (openwork-server) · review
├── packages/        35 shared libraries (types, sandbox*, automations, codemode, …)
├── ee/              Den control plane (den-api, den-web, gateway, den-db, workbot, …)
├── evals/           standalone test/eval workspace: core journeys, proofs, worlds, testkit
├── worlds/          script worlds (preview-*, dev-*, live-*, workshop-*) driven by `pnpm world`
├── scenarios/       composable scenario packages (onboarding, workshop-live, …)
├── docs/            engineering docs (Mintlify public docs live in packages/docs)
├── infra/           Terraform modules (AWS/GCP/Azure/self-host) + managed deployments
├── packaging/       Docker, Helm (openwork-ee), Cloud Run, AUR
├── scripts/         build, contract generation, release, dev orchestration, guards
├── changelog/       dated release-tracker notes
├── reports/         CI/RCA/verification reports
├── legal/           legal copy
├── translated_readmes/
├── AGENTS.md        agent/contributor operating rules
├── DESIGN.md        UI design system (rules P1–P11, S1–S7, C1–C7, V1–V7, T1–T5)
├── STATS.md / STATS_V2.md   generated download statistics snapshots
└── turbo.json, pnpm-workspace.yaml, knip.jsonc, warden.toml, .spectral.yaml, …
```

Workspace globs (`pnpm-workspace.yaml`):

```yaml
packages:
  - "apps/*"
  - "packages/*"
  - "ee/apps/*"
  - "ee/packages/*"
```

`evals/` and `scenarios/` are a **separate** pnpm workspace so test tooling can
never leak into product installs or image builds.

---

## 2. Runtime architecture

### 2.1 Desktop process topology

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Electron main  apps/desktop/electron/main.mjs                                 │
│   BrowserWindow + preload (window.__OPENWORK_ELECTRON__)                      │
│   workspace store · bootstrap/branding · updater · deep links (openwork://)    │
│   browser panel (WebContentsView tabs, partition persist:openwork-browser)    │
│   computer control (macOS ComputerUse.app / Windows .exe / remote X11)        │
│   ui-control HTTP bridge (loopback + bearer token, discovery JSON)            │
│   automation runner → Den over HTTPS                                          │
│                          │ in-process import (runtime.mjs)                    │
│                          ▼                                                    │
│   openwork-server  apps/server  (startEmbeddedServer on 127.0.0.1:48000-51000)│
│     REST · SSE · /opencode + /opencode2 proxy · static web UI · approvals     │
│                          │ spawns managed engines                             │
│                          ├── OpenCode v1 sidecar  (resources/sidecars/opencode)│
│                          └── OpenCode v2 sidecar  (opencode2) pooled/draining  │
└───────────────────────────────────────────────────────────────────────────────┘
        ▲ HTTP + Bearer (client / host token)          ▲ HTTPS
        │                                              │
  Renderer (apps/app, file:// or Vite)            Den + inference Gateway + cloud MCP
```

Ports actually used:

| Port | Owner |
|---|---|
| `48000–51000` | Embedded openwork-server (`OPENWORK_SERVER_PORT_RANGE_START/END`), sticky per workspace |
| `8787` | Standalone `openwork-server` default |
| `8788` | Den API (Helm/Docker) |
| `8790` | Den API local dev default |
| `8791` | Inference Gateway local dev default |
| `8795` | Headless runner default |
| `3005` | Den Web (Next) |
| `5173` | Vite renderer (dev) |
| `9223–9227` / `OPENWORK_ELECTRON_REMOTE_DEBUG_PORT` | Chromium CDP, loopback only |

### 2.2 Cloud topology

```
Desktop (apps/app)
   │  Den session token (Bearer) / den_ API key (x-api-key)
   ▼
Den API  ee/apps/den-api  ──────────────► MySQL 8.4 / PlanetScale (Drizzle)
   │   · Better-Auth (session, OAuth provider, SCIM, SSO, device flow)
   │   · org/team/permission/desktop-policy control plane
   │   · MCP gateway: /mcp, /mcp/agent, /mcp/admin, per-connection servers
   │   · automations, remote sessions, workflows, apps, telemetry, audit
   ├──► Inference Gateway  ee/apps/gateway   (OpenWork Models + org provider keys + Auto Router)
   ├──► den-gateway  ee/apps/den-gateway     (per-instance browser proxy in front of Cloud)
   ├──► headless-runner  ee/apps/headless-runner  (model + MCP + scratch FS, no shell)
   ├──► workbot  ee/apps/workbot  + workbot-server/ui  (one chat per member)
   └──► Cloud sandbox (Daytona/Freestyle/Differently) running openwork-server + documents proxy
```

Den Web (`ee/apps/den-web`) is the Next.js dashboard/auth UI. Landing
(`ee/apps/landing`) is the marketing site and agent-discovery surface.

---

## 3. Monorepo map

### 3.1 Apps

| Path | Package | Files (TS/TSX) | Purpose |
|---|---|---|---|
| `apps/app` | `@openwork/app` | 935 | React 19 + Vite UI used by desktop, web and headless-web worlds |
| `apps/desktop` | `@openwork/desktop` | (Electron `.mjs`) | Electron shell: windows, IPC, browser pane, computer use, updater, packaging |
| `apps/server` | `openwork-server` | 265 | Filesystem-backed HTTP API for remote clients; proxies OpenCode; host-owned engine lifecycle |
| `apps/review` | `@openwork/review-app` | 30 | Next.js evidence-review viewer (launches Freestyle/Daytona previews from reports) |

### 3.2 Packages (35 product packages + docs site)

```
automations            browser-tabs       calendar          codemode
computer-use           connect-link       daytona-evidence  documents
email                  enterprise-mcp-client                enterprise-mcp-mock-server
evidence-provider      features           free-auto         freestyle
headless-threads       install-config     managed-deployments   mcp-apps
opencode-plugin        openwork-bootstrap openwork-ui-mcp   paths
presentation           remote-sessions    review            sandbox
sandbox-daytona        sandbox-differently                  sandbox-freestyle
sdk                    types              ui                workbook
world
```

`packages/docs/` holds the Mintlify documentation site (no `package.json`), so it
is not a workspace package; there are **35** real packages.

### 3.3 Enterprise apps and packages

| Path | Package | Purpose |
|---|---|---|
| `ee/apps/den-api` | `@openwork-ee/den-api` | Hono control plane, MCP gateway, Better-Auth, billing, admin (~163k LOC, 496 explicit routes, 229 test files) |
| `ee/apps/den-web` | `@openwork-ee/den-web` | Next 16 dashboard/auth UI |
| `ee/apps/gateway` | `@openwork-ee/gateway` | Inference proxy / org provider gateway / Auto Router |
| `ee/apps/den-gateway` | `@openwork-ee/den-gateway` | Cloud-instance browser gateway (resolve instance, proxy tokens) |
| `ee/apps/headless-runner` | `@openwork-ee/headless-runner` | Cheap headless agent sessions |
| `ee/apps/workbot` | `@openwork-ee/workbot` | Standalone Workbot host |
| `ee/apps/landing` | `@openwork-ee/landing` | Marketing + agent discovery |
| `ee/apps/diagnostics` | `@openwork-ee/diagnostics` | MCP compatibility probe + Connect fault simulator |
| `ee/apps/enterprise-mock-lab` | `@openwork-ee/enterprise-mock-lab` | Loopback control plane for synthetic enterprise MCP |
| `ee/apps/den-worker-runtime` | — | Worker image glue (documents editor proxy, OpenCode install) |
| `ee/packages/den-db` | `@openwork-ee/den-db` | Drizzle schema (190 tables), migrations, encrypted columns |
| `ee/packages/cloud-runtime` | `@openwork-ee/cloud-runtime` | Provider-neutral sandbox orchestration contract |
| `ee/packages/den-admin-mcp` | `@openwork-ee/den-admin-mcp` | Read-only analytics MCP over Den MySQL |
| `ee/packages/headless-computer` | `@openwork-ee/headless-computer` | Linux computer per headless conversation |
| `ee/packages/headless-protocol` | `@openwork-ee/headless-protocol` | Typed runner client + wire schemas |
| `ee/packages/telemetry`, `telemetry-contracts` | | Server telemetry ingest/rollups; browser-safe Zod contracts |
| `ee/packages/utils` | `@openwork-ee/utils` | TypeIDs, gateway key/routing, egress guard, AWS/Microsoft/Google helpers |
| `ee/packages/workbot-server`, `workbot-ui` | | Workbot conversation shaping and page |

---

## 4. End-to-end flows

### 4.1 Desktop boot

```
index.html (theme bootstrap)
 └ src/index.react.tsx  startup promise:
     startWebErrorMonitoring → bootstrapTheme → initLocale → startDeepLinkBridge
     → initializeDenBootstrapConfig → createDefaultPlatform → getReactQueryClient
     → HashRouter (desktop) | BrowserRouter (web)
 └ shell/providers.tsx
     BootStateProvider → ServerProvider → ArchitectureMismatchGate → DenAuthProvider
       → DesktopRuntimeBoot (IPC bridge):
            Tauri migration ingest
            → workspaceBootstrap()
            → runtimeBootstrap() (starts embedded openwork-server, ports/tokens)
            → publish openwork-server settings to renderer
            → mark boot ready
       → ConnectLink → DesktopConfig → BrandTheme → RestrictionNotice → LocalProvider
       → bridges (AutomationRunner, GlobalQueueDrainer, AutoRejectedTurnRecovery,
                   FreeAutoAnalytics, KeepAwake)
       → ReloadCoordinator → AppRoot
 └ shell/app-root.tsx gates:
     EnterpriseActivationGate → DenSigninGate → OpenWorkWebAccessGate
       → CloudWorkspaceStatusProvider → Routes + overlays
```

`BootPhaseId` values: `idle | bootstrapping-workspaces | starting-openwork-server |
starting-engine | activating-workspace | ready | error`.

Runtime manager (`apps/desktop/electron/runtime.mjs`) resolves port and tokens
(`openwork-server-tokens.json`, `openwork-server-state.json`), loads
`server/dist/embedded.js`, calls
`startEmbeddedServer({host:"127.0.0.1", corsOrigins:["*"], approvalMode:"auto",
manageOpencode, resumeInterruptedTasks:true, ...})`, then issues/reads an owner
token. `engineStart()` reuses a healthy server (sticky retarget) or restarts.

### 4.2 Create a workspace

1. Renderer calls desktop `workspaceCreate(input)`.
2. Main creates the directory, writes `.opencode/openwork/config.json`, updates
   `openwork-workspaces.json` (`selectedId`), returns `WorkspaceInfo`.
3. Renderer calls `runtimeBootstrap()` / `engineStart(projectDir)`; the embedded
   server adds the workspace to `server.json` and starts (or reuses) an engine.
4. Route navigates to `/workspace/<id>/session`.
5. `useWorkspaceRouteState` loads sessions, resolves the endpoint
   (`/opencode` v1 or `/opencode2` v2), commits selection.

### 4.3 A chat turn (prompt → streamed answer)

```
Composer (Lexical) → onSendDraft (shell/session-route.tsx)
  → optimistic pending conversation + draft parts
  → session.admit/prompt via opencode client (v1) or v2 adapter
  → ReactSessionRuntime mounts workspace sync (one per workspace+baseUrl+token)
      subscribe: GET /event (v1) or /api/event (v2) through openwork-server
  → events normalized:
      v1: normalizeEvent(raw)
      v2: translateV2Event(raw, state) → v1-shaped OpencodeEvent[]
  → applyEvent in domains/session/sync/session-sync.ts:
      session.created/updated/deleted  → snapshot + activity store
      message.updated                  → transcript UIMessage upsert, reply model
      message.part.updated             → toUIParts → transcript cache
      message.part.delta               → delta flush lanes (rAF foreground /
                                          timeout background) → coalesced append
      permission.asked / question.asked→ interaction caches
      session.idle / status / execution→ run status, activity, keep-awake
      shell/subagent events            → background shell + notices
  → SessionSurface renders:
      deriveRenderedSessionMessages(snapshot + live + optimistic)
      MessageList → groupMessages → part renderers
        text → Markdown (shiki/mermaid/katex, DOMPurify)
        reasoning → ReasoningBlock
        tools → Bash/Edit/Write/Read/Grep/Glob/Lsp/ApplyPatch/Skill/TodoWrite/
                Webfetch/Websearch/Question renderers
        MCP/dynamic → CapabilityCallLine, ConnectionCard, CredentialPromptCard,
                      McpAppFrame, CodeModeTool, automation proposal, notices
      consecutive tool-only messages fold into ToolAggregateGroup /
      TextToolAggregateGroup (“Worked for …”), answer stays visible
  → side panel: artifacts synced from transcript targets (panelTabStore)
```

Scroll state is persisted per session (`scroll-store`), find is
`find-store`/`SessionFindBar`, queued sends go through
`queued-drain-machine.ts` with an admission probe and single-flight.

### 4.4 Permission and question handling

- `permission.asked` / `question.asked` land in TanStack Query caches
  (`permissionKey`, `questionKey`), not in ad-hoc React state.
- `PermissionApprovalPanel` / `QuestionPanel` render in the session surface;
  answers go back through the opencode client.
- `settlePermissionState` / `settleQuestionState` write settled markers so an
  in-flight list cannot resurrect a resolved interaction.
- Organization/agent permissions are also enforced **inside the engine** via
  `apps/server/src/opencode-plugins/openwork-agent-permissions-v2.ts`, and
  desktop policies via `managed-policy*.ts`.

### 4.5 MCP connections and tool calls

Two paths:

1. **Local MCP** — user adds a server (`add-mcp-modal` + `submitMcpEntry`),
   written into `.opencode/opencode.json`; the engine loads it natively. Status is
   read from engine MCP status and normalized by `mcp-status-synchronization.ts`.
2. **Cloud MCP (Den)** — `openwork-cloud` MCP server points at
   `${api}/mcp/agent`; direct servers at `/mcp/agent/connections/:id`. Desktop
   mints an `ow_mcp_at_` token (`POST /v1/mcp/token`), then
   `connections/store.ts#syncCloudControlMcp` reconciles:
   `cloud-mcp-reconciler` → `cloud-mcp-submit-readiness` → `cloud-mcp-user-state`
   → managed engine config → engine reload → post-reload status polling.
   Silent re-auth is attempted for candidates (`mcp-silent-reauth.ts`).

MCP Apps execute through `McpAppFrame` (sandboxed HTML from
`/mcp-apps/sandbox`), with result caching, discovery scheduling and
presentation caching in `app/lib/mcp-app-*.ts`.

### 4.6 OpenWork Cloud sign-in (desktop handoff)

```
desktop  → open ${web}/signin?…                (buildDenAuthUrl)
web      → Better Auth session
web      → POST /v1/auth/desktop-handoff       → { grant, expiresAt, openworkUrl }
browser  → openwork://auth?grant=…             (deep link)
desktop  → POST /v1/auth/desktop-handoff/exchange { grant }
                                             → { token, user, organization, connectEnabled }
desktop  → stores token (openwork.den.authToken), selects org, pulls
           /v1/me, /v1/me/desktop-config, /v1/me/library, resource snapshot
```

Sign-in intent/return state is persisted (`den-sign-in-intent.ts`,
`den-sign-in-return.ts`) so the user lands back on the same route and draft.
Reauth for sensitive writes is a separate, short-lived flow
(`/reauth/complete`, `/reauth/desktop`, `reauth-dialog`).

### 4.7 Automations

```
Den: automation + automation_revision + automation_run (+ runner notifications)
     packages/automations (pure): schedules, DST, occurrence identity,
       claim windows, state transitions, due selection, engine adapter contract
     ee/apps/den-api/src/automations/*: repository (MySQL), leases, scheduler loop,
       headless-agent-executor, cloud-agent-executor, runner-auth
Runner (desktop): apps/desktop/electron/automation-runner.mjs
     registers, publishes inventory every 60s, polls work, executes via
     local openwork-server / opencode, journals each run
Runner (cloud): headless-runner turns
Client UI: domains/automations + packages/calendar (calendar blocks, runs in range)
```

### 4.8 Cloud sandbox instance

```
Desktop → GET /v1/cloud/instance
Den     → cloud-runtime orchestrator (Daytona provider):
            provision/wake/stop/deprovision, checkpoint flush, endpoint TTL
Browser → den-gateway /... → POST /v1/cloud/gateway/resolve
            → { url, clientToken, hostToken, expiresAt }
        → proxy to instance openwork-server with injected tokens
```

### 4.9 Headless agent session (Den/Slack/Workbot)

```
POST /v1/sessions/:id/turns { messageId, prompt,
   credentials: { mcpToken, modelAccess, resumeGrant, indexCapability } }
 → model: AI Gateway (anthropic | openai | openai-responses)
 → tools: OpenWork MCP /mcp/agent (per-turn member token)
 → files: per-session SQLite rows + blob segments; no host FS, no shell unless
          computer:true
 → events: SSE ready/changed/text/tool (WebSocket on celld)
```

### 4.10 Updates and engine migration

- Updater: `electron-updater` with stable feed
  `https://github.com/different-ai/openwork/releases/latest/download` and an
  alpha feed (macOS only). Channel persisted in
  `userData/electron-updater-channel.v1.json`. Verified previous-version recovery
  (`recovery.mjs`, SHA-512, stable only). Windows defers install until
  `session-end`.
- Engine v1→v2: **host-owned** migration with backups and idle checks, on by
  default, independent of Den features. The renderer only observes status
  (`shell/engine-migration.tsx`) and shows non-blocking progress. Manual switches
  keep explicit user confirmation. The retired `engineV2ForceUpgrade` gate must
  never be restored.

### 4.11 Free Auto (signed-out desktop)

Contract in `packages/free-auto`; local relay in
`apps/server/src/free-auto`; guest path in `ee/apps/gateway/src/free/*`.

```
solve session proof-of-work → sign desktop proof (device key + release tag v3)
  → relay verifies → Gateway issues allowance → chat/responses proxied
Signed-in members instead use their Models key (or Den free credential at
/v1/inference/free/credential).
```

The relay only serves while a **user-started** task window is open
(15 min idle / 2 h max). Kill switches: `OPENWORK_DISABLE_FREE_INFERENCE`,
`OPENWORK_DISABLE_HOSTED_MODELS`, `VITE_DISABLE_OPENWORK_MODELS`.

### 4.12 Den MCP gateway (`search_capabilities` / `execute_capability`)

1. `src/mcp/catalog.ts` builds operations from the generated OpenAPI document
   (cached 5 min); names derived from method+path, max 49 chars.
2. `src/mcp/search.ts` tokenizes (camelCase), singularizes, applies stopwords and
   synonym groups, scores name (6/5) > prefix (3) > summary (2) > path (1) >
   synonyms (3/1), with exact-name promotion.
3. `/mcp` exposes one tool per operation (in-process `invokeMcpOperation`).
   `/mcp/agent` exposes the search+execute facade plus direct tool namespaces
   (`run-workflow`, `open-app`, `remote-session`, `openwork-bot`, skill tools,
   app builder, Code Mode, connection status).
4. `executeCapabilityTool` → `capability-registry.ts` / `executeMarketplaceCapability`
   resolves native operations, Google/Microsoft providers, external MCP
   connections, marketplace skills, workflows, apps and remote-session
   capabilities.

---

## 5. `apps/app` — the shared UI

React 19 + Vite SPA, single entry `src/index.react.tsx`. Used by Electron
(`HashRouter`), plain web (`BrowserRouter`), gateway web, and headless-web worlds.
Layer rules are enforced (`madge --circular` reports zero cycles).

```
src/
├── app/                 FRAMEWORK-FREE (no React imports): clients, bridges, cloud helpers
│   ├── lib/             76 modules — opencode, openwork-server, den, desktop IPC, analytics
│   ├── cloud/           desktop restrictions, cloud sync, imported state
│   ├── utils/           model/provider/plugin formatting, platform helpers
│   └── constants.ts, enablement.ts, extensions.ts, mcp.ts, theme.ts, types.ts
├── components/          chat/, markdown/, tools/, ui/ (shadcn-style primitives)
├── i18n/                locales (en, ja, zh, vi, pt-BR, ru) + t()
├── lib/                 message/tool/artifact/code-mode derivations
├── react-app/
│   ├── shell/           bootstrap, providers, routes, palette, menus, control, migration
│   ├── kernel/          server, local prefs, notifications, activity, model config, platform
│   ├── infra/           query client, provider-list cache, workspace server client
│   ├── design-system/   reusable primitives + modals
│   └── domains/         activity apps automations calendar cloud connections dashboard
│                        models onboarding session settings shortcuts workspace
└── styles/              colors.css, tailwind-theme.css
```

### 5.1 Routes (exact)

| Path | Element |
|---|---|
| `/signin` | `ForcedSigninPage` |
| `/onboarding` | `OrgOnboardingPage` |
| `/welcome` | `WelcomeRoute` (desktop redirects to `/session`) |
| `/session`, `/session/:sessionId` | `SessionRoute` (compatibility) |
| `/workspace/:workspaceId/session`, `…/session/:sessionId` | `SessionRoute` (canonical) |
| `/automations`, `/calendar`, `/activity`, `/apps`, `/apps/:appId`, `/dashboard`, `/dashboard/apps/:appId` | `SessionRoute` (page chosen inside) |
| `/workspace/:workspaceId/extensions/*`, `/extensions/*` | `SessionRoute` (Library surface) |
| `/workspace/:workspaceId/settings/*`, `/settings/*` | `SettingsRoute` |
| `/`, `*` | redirect to `/session` |

**URL is authoritative** for workspace and primary session. Legacy localStorage
values (`openwork.react.activeWorkspace`, `openwork.react.sessionByWorkspace`)
are restore/fallback memory only. Never silently fall back to the first
workspace — show a not-found state.

Route builders live in `shell/workspace-routes.ts`
(`workspaceSessionRoute`, `workspaceSettingsRoute`, `automationsRoute`,
`calendarRoute`, `dashboardRoute`, `globalSettingsRoute`,
`workspaceExtensionsRoute`, …). Settings path parsing is
`shell/settings-route.tsx#parseSettingsPath` → `{ tab, redirectPath,
advancedSection?, extensionsSection?, extensionDetailId? }`.

### 5.2 Framework-free layer (`src/app`)

**Name/type contracts**

- `types.ts` — `Client`, `ProviderListItem`, `MessageInfo`, `MessageWithParts`,
  `PromptMode`, `ComposerPart`, `ComposerDraft`, `ArtifactItem`,
  `OpencodeEvent`, `View`, `ReleaseChannel`, `EngineRuntime`,
  `SETTINGS_TAB_VALUES` / `SettingsTab`, `WorkspaceState`, `McpServerEntry`,
  `McpStatus`, `PendingPermission`, `PendingQuestion`, `TodoItem`, `ModelRef`,
  `WorkspaceDisplay`, `UpdateHandle`, …
- `constants.ts` — `MODEL_PREF_KEY`, `SESSION_MODEL_PREF_KEY`,
  `THINKING_PREF_KEY`, `VARIANT_PREF_KEY`, `DEFAULT_MODEL`
  (`opencode/big-pickle`), `OPENWORK_EXTENSION_CATALOG`, `MCP_QUICK_CONNECT`.
- `extensions.ts` — `OpenWorkExtensionManifest`, contribution/resource types,
  `BUILT_IN_OPENWORK_EXTENSION_MANIFESTS`, `isTrustedBuiltInExtension`.
- `enablement.ts` — `evaluateEnablement(conditions, ctx)`.
- `mcp.ts` — `normalizeMcpSlug`, `canonicalMcpServerName`, `getMcpIdentityKey`,
  `validateMcpServerName`, `removeMcpFromConfig`, `parseMcpServersFromContent`.
- `theme.ts` — `bootstrapTheme`, `getInitialThemeMode`, `setThemeMode`,
  `subscribeToTheme` (keys `openwork.react.settings.theme-mode`, legacy
  `openwork.themePref`).

**Clients (`src/app/lib`)**

| File | Key exports |
|---|---|
| `opencode.ts` | `createClient`, `createDesktopFetch`, `unwrap`, `createPromptMessageID`, `hasAcceptedPromptMessage`, `readPromptAdmission`, `waitForHealthy` |
| `opencode-v2-adapter.ts` | `translateV2Event`, `createV2EventTranslationState`, `mapV2Agent`, `mapV2SessionError`, `mapV2McpStatuses`, `createClientV2`, `isOpencodeV2Client`, `mergeV2CommandCatalog` |
| `opencode-session.ts` | `abortSession(Safe)`, `revertSession`, `unrevertSession`, `forkSession`, `setSessionArchived`, `setSessionModel`, `shellInSession`, `listCommands` |
| `opencode-interruption.ts` | `interruptSessionTurn`, `submitAfterInterruption`, `submitImmediateSessionTurn`, `sendSessionCommand`, `holdSessionWork`, `sessionHasPendingSubmission` |
| `opencode-session-native.ts` | `composeNativeSessionSnapshot`, `composeNativeSessionHistory(WithRetry)`, `getNativeSession`, `deleteNativeSession` |
| `openwork-server.ts` | `createOpenworkServerClient`, `normalizeOpenworkServerUrl`, `read/writeOpenworkServerSettings`, `OpenworkServerClient` (≈200 methods: workspaces, files, skills, plugins, MCP, MCP apps, approvals, audit, env, engine, permissions, cloud sync, session groups, diagnostics…) |
| `den.ts` | `createDenClient` (102 methods), `resolveDenBaseUrls`, `readDenSettings`, `writeDenSettings`, `selectDenActiveOrganization`, `isSelfHostedControlPlane`, `getDenMcpUrl`, bootstrap config helpers |
| `desktop.ts` | `desktopBridge`, `desktopFetch(ViaMain)`, `openDesktopUrl(WithStatus)`, `revealDesktopItemInDir`, `relaunchDesktopApp`, `subscribeDesktopDeepLinks`, `readInitialDesktopBootstrapConfig` |
| `analytics.ts` | `initAnalytics`, `captureAnalyticsEvent`, `markTaskRunStart`, `takeTaskRunStart` |
| `telemetry` (`den-telemetry.ts`) | `trackTelemetryEvent`, `trackSessionActive`, `trackTaskStarted/Completed/Failed` |
| `version-gate.ts` | `compareVersions`, `isUpdateAllowed`, `selectStableDesktopUpdate`, `resolveAutomaticStableDesktopUpdate` |
| `inference-access.ts` | Free/Auto status schemas, wall/quiet/unavailable copy, `preflightAutoSubmission`, `autoPickerCopy`, `openAlternativeModelPicker` |
| `den-sign-in-intent.ts`, `den-sign-in-return.ts` | sign-in intent TTL, org selection pending, return-to-route/draft |
| `diagnostics-bundle.ts`, `diagnostic-sanitizer.ts` | redacted diagnostics ZIP/JSON; string/record sanitizers |
| `startup-diagnostics.ts` | boot phase reporting, `markStartupStep`, `failStartup`, `createStartupDiagnostics` |
| `den-library.ts`, `den-mcp-discovery.ts`, `den-org-memory.ts`, `den-dashboard-links.ts` | Den library/access parsing, MCP discovery checks, remembered org, dashboard deep links |
| `mcp-app-*.ts` | discovery scheduler, presentation cache, result cache, resolution retry, open loads |
| `background-shell-tasks.ts`, `subagent-notices.ts` | parse engine shell/subagent completion into UI notices |
| `perf-log.ts`, `dev-log.ts`, `app-inspector.ts` | perf ring buffer, dev log ring, `window.__openwork` inspector |

### 5.3 Kernel (provider stack and state)

| Module | Responsibility / exports |
|---|---|
| `kernel/platform.tsx` | `PlatformProvider`, `usePlatform`, `createDefaultPlatform` (native context menu, open URL, relaunch, notifications, `storage(name)`) |
| `kernel/server-provider.tsx` | `ServerProvider`, `useServer`, `serverReducer`; persists `openwork.server.list` / `openwork.server.active`; health poll 10 s |
| `kernel/local-provider.tsx` | `LocalProvider`, `useLocal`; UI state `openwork.ui`, preferences `openwork.preferences` (thinking, variant, default model, release channel, feature flags, onboarding, analytics, notifications, link policy, keep-awake) |
| `kernel/model-config.ts` | `readStoredDefaultModel`, `writeStoredDefaultModel`, workspace default model keys (`openwork.workspaceDefaultModel.v1.<scope>`), `resolveNewTaskModel` |
| `kernel/workspace-default-model-sync.ts` | mirrors workspace default model to `PUT /workspaces/:id/default-model` (disabled when 404) |
| `kernel/notification-store.ts` | persistent notification centre (Zustand) |
| `kernel/activity-*`, `system-state.ts`, `server-provider-state.ts` | activity feed, reload/reset/system state |

### 5.4 Shell

- `providers.tsx` — `resolveDefaultServerUrl()` (desktop `http://127.0.0.1:4096`;
  web `VITE_OPENWORK_URL + /opencode`), `AppProviders`, `EnterpriseAwareAppProviders`.
- `boot-state.tsx` — `BootPhaseId`, `BootStateProvider`, `useBootState`,
  `useBootOverlayVisible`.
- `desktop-runtime-boot.ts` — `DesktopRuntimeBoot` / `useDesktopRuntimeBoot`.
- `desktop-local-openwork.ts`, `openwork-connection.ts` — readiness probing,
  stale connection detection, `ensureDesktopLocalOpenworkConnection`.
- `shell-config.tsx` — 15 visibility/feature switches (`openwork.shell-config`).
- `reload-coordinator.tsx`, `use-engine-reload.ts`,
  `engine-reload-escalation.ts`, `engine-routing-poller.ts` — engine reload
  convergence and blue/green routing.
- `ui-state-store.ts` — sidebar/panel persistence (`openwork:ui-state:v1`),
  `toggleSidebar`, `setSidePanelState`, `setApplicationMenuVisible`.
- `session-memory.ts` — restore memory only: `openwork.react.activeWorkspace`,
  `openwork.react.sessionByWorkspace`, `openwork.react.workspaceOrder`,
  `openwork.react.workspaceProjectDimension`.
- Shortcuts: `use-shell-shortcuts.ts`, `new-session-shortcut.ts`,
  `thinking-mode-shortcut.ts`, `fast-mode-shortcut.ts`,
  `favorite-model-shortcut.ts`, `settle-session-shortcut.ts`,
  `session-number-shortcuts.ts`, `session-search-dialog.tsx`.
- Command palette: `command-palette.tsx` + `command-palette-{models,recents,search,sessions,settings}.ts`.
  Action ids include `new-session`, `open-in-split-view`, `new-split`,
  `models.next-pinned`, `models.next-source`, `models`, `agents`, `move-to-group`,
  `accessible-items`, `open-docs`, `open-feedback`, `sidebar.toggle`,
  `automations.open`, `calendar.open`, `dashboard.open`, `workspace.create`,
  `cloud.sign_in`, `agent:*`.
- Error handling: `app-error-boundary.tsx` (`AppErrorBoundary`, `buildCrashReport`,
  re-exports `redactCrashText`).

### 5.5 Control registry (agent-driven UI)

`shell/control/control-provider.tsx` publishes `window.__openworkControl`:

- API: `version`, `snapshot`, `listActions`, `execute`, `context`, `query`,
  `command`, `setEnabled`, `subscribe`.
- `kind: "query"` = concurrent, side-effect-free read (must not focus the
  desktop window); `kind: "command"` = serialized mutation, may take
  `expectedRevision`.
- Action metadata: `effects`, `confirmation`, `availability`, `executor`.
- Hooks: `useOpenworkControl`, `usePublishOpenworkContext`, `useControlAction(s)`,
  `OpenworkRouteControlActions`, `useUiControlMailbox`.
- Context projection: `shell/openwork-context-projector.ts` combines route,
  workbench store, chrome and panel tabs into `OpenworkContextSnapshot`;
  `OpenworkContextPublisher` publishes it. The same contract is exposed by the
  desktop loopback bridge and by `packages/openwork-ui-mcp`.

### 5.6 Session domain

Subfolders: `chat/`, `surface/` (+`surface/composer/`), `sync/`, `sidebar/`,
`panel/`, `artifacts/`, `terminal/`, `modals/`, `status/`, `computer/`,
`remote-threads/`, `search/`, `models/`, `control/`.

Highlights:

| Area | Key files / symbols |
|---|---|
| Page & panes | `chat/session-page.tsx` (`SessionPage`), `workbench-store.ts` (retained tabs, split session, focused pane — process memory), `workbench-panel-group.tsx`, `responsive-session-layout.tsx`, `pane-runtime.ts` |
| New task | `new-task-composer.tsx`, `new-session-destination.ts`, `pending-conversation-store.ts`, `draft-first-send.ts` |
| Transcript | `surface/session-surface.tsx`, `use-displayed-messages.ts`, `session-render-state.ts`, `session-history.tsx` + pages, `scroll-controller/store/overlay`, `find-store/bar` |
| Composer | Lexical editor (`surface/composer/editor.tsx`), pills/tokens (skills, connectors, session references, mentions), plus menu, suggestion menu, search ranking (Damerau-Levenshtein), slash commands, pasted text collapsing, dictation |
| Sync | `sync/session-sync.ts` (module singleton per workspace+baseUrl+token, ref-counted, retained while busy/pending), `sync-stream-lifecycle.ts` (`connecting|live|reconnecting|auth-blocked|stale`), `session-transcript-deltas.ts`, `transcript-reconcile.ts`, `message-merge.ts`, `draft-store.ts` (`openwork.session-drafts.v2`) |
| Models | `surface/session-model-store.ts` (`openwork.sessionModels.v1`), `session-mode-memory.ts` (`openwork.sessionAgents.v1`), `model-availability.ts`, `model-removal*.ts`, `model-recovery-store.ts`, `sync/auto-route-store.ts` |
| Sidebar | `sidebar/app-sidebar.tsx`, `sidebar-lanes.tsx` (20 px glyph lane + 44 px label lane), `session-management-store.ts` (groups, pins, archived, settle at `openwork.react.sessionManagement`), `session-settle.ts`, `session-feed.ts`, `session-order.ts`, `session-reorder.tsx` |
| Panel | `panel/side-panel.tsx`, `panel-tab-store.ts` (`openwork:panel-tabs:v1`; tab types `artifact|browser|app|mcp-app|remote-thread`), browser presentation/floating card/bounds sync, agent viewport |
| Artifacts | `artifact-panel.tsx`, `open-target.ts` / `resolve-open-target.ts` (classify browser/markdown/code/sheet/slides/document/image/pdf/html/text/external), CodeView (`@pierre/diffs`), CodeMirror editor, spreadsheet model/editor, previews (markdown/HTML sandbox/PDF), file tree (`@pierre/trees`) |
| Terminal | `terminal-dock.tsx` (xterm; desktop IPC create/write/resize/kill, data/exit events) |
| Status | `session-activity-store.ts` (`idle|thinking|responding|error|compacting|waiting`), `session-attention.ts`, `session-progress.ts`, `background-shell-store.ts`, `keep-awake-bridge.tsx` |
| Computer | `computer-store.ts`, `computer-panel/control/request-panel`, `cloud-computer-control.tsx`, `computer-popout.ts` |
| Remote threads | `remote-thread-store.ts`, `remote-thread-actions.ts`, `remote-thread-view.ts`, `remote-thread-panel.tsx`, `remote-thread-answer-card.tsx`, `use-remote-thread-conversation.ts` |

### 5.7 Other domains

| Domain | Contents |
|---|---|
| `workspace/` | create/rename workspace modals, progress reducer, local panel |
| `settings/` | shell (page/nav groups), pages (general, ai, ollama, preferences, appearance, shortcuts, computer use, environment, updates, debug, advanced, cloud account, cloud providers, mcp, plugins, extensions/Library, claude import, recovery, diagnostics), state (extensions store, updater state, feature flags, debug view model), cloud (control-plane URL editor, session provider, agent access card), panels (authorized folders, effective permissions) |
| `connections/` | `store.ts` (MCP lifecycle), `openwork-server-store.ts`, add-MCP modal/submission, MCP auth modal, cloud MCP reconciler/readiness/user-state/maintenance/diagnostics/cache, silent re-auth, connector identity, managed engine config, policy provider reconcile, provider-auth store/modal, live provider sync, gateway model access |
| `cloud/` | `den-auth-provider.tsx` (status/user/refresh, retry cooldowns, Sentry session, deep-link exchange), desktop config provider, forced sign-in, sign-in return, org onboarding |
| `models/` | model catalog, picker UI/search, org default model handling |
| `automations/`, `calendar/` | scheduling UI + desktop runner bridge; automation/meeting calendar |
| `apps/` | saved/generated apps, artifact views, builder parts |
| `activity/`, `dashboard/`, `shortcuts/`, `onboarding/` | activity feed; dashboard tiles; model shortcuts + chord parsing; welcome/provider selection |

### 5.8 Local storage keys (selected)

```
openwork.preferences                     openwork.ui
openwork.server.list / .active           openwork.shell-config
openwork.defaultModel                    openwork.sessionModels(.v1)
openwork.workspaceDefaultModel.v1.<scope> openwork.modelCollections.v1
openwork.react.activeWorkspace           openwork.react.sessionByWorkspace
openwork.react.workspaceOrder            openwork.react.sessionManagement
openwork.session-drafts.v2               openwork:panel-tabs:v1
openwork:ui-state:v1                     openwork.den.baseUrl / .authToken
openwork.den.lastOrganization:<scope>     openwork.den.signInReturn.v1
openwork.den.desktopSignInStartedAt      openwork.den.orgSelectionPendingAt
openwork.modelDisplayMemory.v1            openwork.workspaceAvatars.v1
openwork.react.settings.theme-mode        openwork.analytics.distinctId
```

---

## 6. `apps/desktop` — Electron shell

`main.mjs` (~3,160 lines) is a composition root: applies the blank-slate profile
first, installs stdio/socket guards, initialises Sentry, resolves distribution,
then creates `workspaceStore`, `runtimeManager`, `computerControl`,
`browserPanel`, `uiControlServer`, `desktopAutomationRunner`, `keepAwake`,
`quitSequencer`, registers IPC, creates the window, boots the runtime in the
background, installs the menu and starts the updater.

### 6.1 Electron modules (`apps/desktop/electron`)

| File | Purpose |
|---|---|
| `main.mjs` | Composition root, `desktopCommandHandlers`, window creation, PTY IPC, brand app/icon, skills import, config read/write, nuke, connect links, notifications, arch detection, lifecycle |
| `preload.mjs` | `contextBridge.exposeInMainWorld("__OPENWORK_ELECTRON__", …)`; deep-link/menu/fullscreen DOM events; anchor interception |
| `runtime.mjs` | Embedded server lifecycle, engine sidecars, ports/tokens, system CA + chain repair, user env, dev paths (`createRuntimeManager`, `createSystemCaCertificateVerifyProc`, `prioritizeWorkspacePaths`, `reconcileInjectedUserEnv`, …) |
| `workspace-store.mjs` | `createWorkspaceStore` — `openwork-workspaces.json`, bootstrap config, first-launch workspace, token/config recovery, export/import |
| `nuke.mjs` / `nuke-worker.mjs` | Fresh-start deletion manifest + detached cleanup worker |
| `migration.mjs` | Tauri→Electron snapshot (`migration-snapshot.v1.json` → `.done.json`) |
| `quit-sequence.mjs` | Bounded single-shot `before-quit` teardown |
| `process-resilience.mjs` | `createRendererCrashRecovery`, socket guards, `runDetachedTask` |
| `startup-log.mjs` | `logs/startup.log` phases (`createStartupLog`, `startupPhase`, `withStartupPhase`) |
| `sentry.mjs` | Sentry init/session/exception + release resolvers |
| `dev-profile.mjs`, `blank-slate-profile.mjs`, `blank-slate-cleanup.mjs` | dev profile hashing/userData isolation; `--blank-slate` temp profile |
| `desktop-distribution.mjs` | `PUBLIC/CLOUD/ENTERPRISE`, `resolveDesktopDistribution`, activation requirements |
| `desktop-free-eligibility.mjs`, `desktop-free-release.mjs` | signed-out Auto eligibility / build-time opt-out |
| `engine-force-policy.mjs` | host-token-only engine force policy |
| `brand-app-name.mjs`, `brand-icon-darwin.mjs`, `brand-icon-windows.mjs` | branding (dock/taskbar/shortcut/icon) |
| `windows-shortcut.mjs`, `linux-desktop-integration.mjs` | `.lnk` repair/scheduler; `.desktop`/MIME integration |
| `window-state.mjs`, `floating-view-window.mjs`, `keep-awake.mjs` | geometry persistence, floating cards, `powerSaveBlocker` |
| `open-external.mjs`, `finite-http-fetch.mjs`, `binary-transfer.mjs`, `system-ca.mjs` | URL opening, loopback-only Node fetch, cancellable transfers, OS CA loaders |
| `secure-vault-key.mjs`, `media-permissions.mjs` | safeStorage-encrypted MCP vault key; microphone/audio-only permissions for local origin |
| `recovery.mjs`, `updater.mjs` | verified previous-release cache; electron-updater feeds/channels/recovery IPC |
| `workspace-file-access.mjs`, `workspace-archive.mjs` | symlink-safe file launch; bounded ZIP workspace export/import |
| `connect-link*.mjs` | EdDSA connect-token verify/exchange/replay/branding |
| `session-runner-adapter.mjs`, `session-runner-journal.mjs` | desktop adapter + per-account atomic journal for `@openwork/remote-sessions` |
| `automation-runner.mjs` | Den automation / remote-session worker |
| `ui-control-server.mjs` | loopback bridge: `/health`, `/snapshot`, `/actions`, `/context`, `/query`, `/command`, `/execute`, `/browser/task`, `/computer/*`, `/webmcp/*` |
| `browser-panel.mjs` | `WebContentsView` tabs, CDP task host, WebMCP, proxy, presentation, thumbnails |
| `webmcp-host.mjs`, `webmcp-policy.mjs`, `browser-content-preload.cjs` | WebMCP broker + frame policy + site runtime |
| `app-menu.mjs`, `context-menu.mjs` | native menu; renderer supplies *data* only (no roles/callbacks) |
| `native-dictation.mjs`, `native/dictation/{main.swift,windows.cs}` | macOS on-device speech / Windows speech helper (NDJSON protocol) |
| `computer-local.mjs`, `computer-windows.mjs`, `computer-targets.mjs`, `computer-scripting.mjs`, `computer-permission-entry.mjs` | computer-use adapters (macOS helper, Windows exe, remote Freestyle/Daytona X11), AppleScript/JXA + Blender bridge, permission ownership |
| `electron/testdata/chain-repair/*` | TLS incomplete-chain repair fixtures |

No tray, no global shortcuts, no `desktopCapturer` — screen capture belongs to
the computer-use helper; thumbnails use `webContents.capturePage`.

### 6.2 IPC surface (`window.__OPENWORK_ELECTRON__`)

| Namespace | Methods |
|---|---|
| root | `invokeDesktop(command, …args)` → `openwork:desktop` |
| `computer` | `onRequest` ← `openwork:computer:request` |
| `dictation` | `onEvent` ← `openwork:dictation:event` |
| `automationRunner` | `onCredentialRejected` |
| `fileSystem` | `getPathForFile(file)` |
| `shell` | `openExternal(url)`, `relaunch()` |
| `system` | `getArchitectureInfo()` |
| `migration` | `readSnapshot()`, `ackSnapshot()` |
| `brandIcon` | `apply(url)`, `getState()` |
| `dev` | `evalRelaunch()` |
| `updater` | `getChannel`, `setChannel`, `check`, `download`, `installAndRestart`, `onDownloadProgress` |
| `recovery` | `recordHealthy`, `list`, `restorePrevious`, `use` |
| `browser` | `show`, `hide`, `setVisibleSession`, `presentation`, `thumbnail`, `openUrl`, `navigate`, `back`, `forward`, `reload`, `bounds`, `state`, `createTab`, `closeTab`, `suspendTab`, `restoreTab`, `releaseTab`, `closeSessionTabs`, `selectTab`, `reorderTabs`, `taskControl`, `setProxy`, `setAgentPermissionRules`, `setControlEnabled`, `setAgentViewport`, `startAgentTurn`, `endAgentTurn`, `tabContextMenu`, `chooseLinkDestination`, `destroy` |
| `terminal` | `create`, `write`, `resize`, `kill`, `onData`, `onExit` |
| `meta` | `desktopBootstrap`, `distribution`, `platform`, `version`, `evalFatalBootstrapFailure` (sync via `*:sync` channels) |

`openwork:desktop` command groups:

- **Workspace**: `workspaceBootstrap`, `workspaceSetSelected`,
  `workspaceSetRuntimeActive`, `workspaceCreate`, `workspaceForget`,
  `workspaceOpenworkRead/Write`, `pickDirectory`, `pickFile`, `resetOpenworkState`
- **Engine/runtime**: `engineStart`, `engineStop`, `engineRestart`, `engineInfo`,
  `runtimeBootstrap`, `runtimeStatus`, `openworkServerInfo`,
  `openworkServerRestart`, `opencodeMcpAuth`, `startupTimings`, `appBuildInfo`,
  `getOpenworkUiMcpCommand`, `getOpenworkUiMcpEnvironment`, `getUiControlBridgeInfo`
- **Models/config/skills**: `readOpencodeConfig`, `writeOpencodeConfig`,
  `listLocalSkills`, `readLocalSkill`, `writeLocalSkill`, `importSkill`,
  `installSkillTemplate`, `uninstallSkill`
- **Files/shell/app**: `__openPath`, `__openWorkspaceFile`, `__revealItemInDir`,
  `__getApplicationsForFile`, `__openWithApp`, `__homeDir`, `__joinPath`,
  `__fetch`, `__cancelTransfer`, `__setZoomFactor`, `__setNativeTheme`,
  `__showContextMenu`, `__cancelContextMenu`, `__setApplicationMenuVisible`,
  `__applyBrandAppName`, `__applyBrandIcon`, `__getBrandIconState`, `__evalRelaunch`
- **Bootstrap/connect**: `getDesktopBootstrapConfig`,
  `debugDesktopBootstrapConfig`, `clearDesktopBootstrapConfig`,
  `setDesktopBootstrapConfig`, `connectLinkVerify`, `connectLinkAccept`
- **Computer use**: `computerSnapshot`, `computerStatus`,
  `computerPresentation`, `computerInteract`, `computerSetup`,
  `computerDismissSetup`, `computerChoose`, `computerHalt`,
  `computerAnswerRequest`, `computerSetFeatureEnabled`,
  `computerSetRemoteEnabled`, `computerSetBackgroundEnabled`,
  `computerResetPermission`, `computerEndTurn`
- **Dictation**: `__startNativeDictation`, `__cancelNativeDictationStart`,
  `__speechDictationMode`, `__startSpeechDictation`, `__stopSpeechDictation`,
  `__abortSpeechDictation`
- **Telemetry/notifications/platform**: `desktopNotificationShow`,
  `desktopSentrySetSession/ClearSession`, `desktopSetKeepAwake`,
  `desktopIntegrationStatus/Install/Remove`, `updaterEnvironment`
- **Destructive**: `nukeOpenworkAndOpencodeConfigPreview`,
  `nukeOpenworkAndOpencodeConfigAndExit`
- **Automation**: `automationRunnerConfigure`

### 6.3 Security posture

- Main renderer: `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: false` (preload needs Node). Privileged channels validate sender.
- Browser tabs: separate partition `persist:openwork-browser`,
  `sandbox: true`, `contextIsolation: true`, `webviewTag: false`,
  `MAX_BROWSER_TABS = 12`.
- `__fetch` rejects non-loopback Node fetch; `no-bare-external-fetch.test.mjs`
  guards it.
- Deep links: EdDSA JWT verified in main, replay ledger
  `userData/connect-link-seen.json`, audience `openwork-desktop-connect`.
- Vault key: 32 bytes in `userData/local-managed-mcp-vault-key.bin`, encrypted via
  `safeStorage`, mode 0600, refuses Linux `basic_text` backend.
- Media permissions allow only the main window's local origin and audio only.

### 6.4 Packaging

| Config | Product | Notes |
|---|---|---|
| `electron-builder.base.yml` | shared | asar, extraResources (`app-dist`, `opencode-plugins`, docs), targets dmg+zip / AppImage+tar.gz / nsis, afterPack/afterSign, GitHub publish |
| `electron-builder.yml` | OpenWork | `com.differentai.openwork`, scheme `openwork` |
| `electron-builder.cloud.yml` | OpenWork Cloud | `openworkDistribution: cloud`, channel `cloud` |
| `electron-builder.enterprise.yml` | OpenWork Enterprise | channel `enterprise` |
| `electron-builder.demo-a.yml` / `demo-b.yml` | Demo A/B | separate ids, `dir` target |

`scripts/electron-build.mjs` stages sidecars (OpenCode v1/v2), computer-use and
dictation helpers, runtime `node_modules`, Sentry config, free-auto marker,
`openwork-server` dist, opencode plugin deps, headless-threads, then builds the
renderer with `OPENWORK_ELECTRON_BUILD=1` (relative asset paths), copies server
dist into the app, syntax-checks every `.mjs` and runs
`check-electron-bridge.mjs`.

Dev: `scripts/electron-dev.mjs` picks a free Vite port, starts Vite then
Electron with CDP.

---

## 7. `apps/server` — openwork-server

Web-standard `Request`/`Response` handler; Bun uses `Bun.serve`, Node/Electron
uses `src/serve-node.ts`. Entry points: `src/cli.ts`, `src/embedded.ts`
(`startEmbeddedServer`), `src/index.ts`. Routing is a custom ordered matcher
(`src/routes/registry.ts`: `addRoute`, `matchRoute`, `pathToRegex`). Auth modes:
`none | client | host | host-token | policy`.

### 7.1 Routes

**Core (`routes/core.ts`)**

`GET /health`, `/w/:id/health`, `POST|GET /dev/log`, `GET /w/:id/status`,
`/w/:id/capabilities`, `/w/:id/workspaces`, `GET /status`, `GET|POST
/runtime/versions`, `POST /runtime/upgrade`, `/w/:id/runtime/*`, `GET /whoami`,
`/capabilities`, `/workspaces`, `GET|PUT /experimental/connect/state`,
`GET /experimental/connect/{skills,automations}`,
`POST /experimental/connect/skills/read`,
`GET /experimental/extensions/actions`, `POST /experimental/extensions/call`,
`POST /experimental/drive-files/call`, `GET|POST /tokens`, `DELETE /tokens/:id`,
`GET /env`, `/env/keys`, `/env/status`, `/env/:key`, `PUT /env`, `DELETE /env/:key`.

**Files (`routes/files.ts`)**

`GET /workspace/:id/inbox[/:inboxId]`, `POST /workspace/:id/inbox`,
`GET /workspace/:id/artifacts[/:artifactId]`, `POST …/artifacts/resolve`,
`POST …/files/sessions`, `DELETE /files/sessions/:sessionId`,
`GET …/files/sessions/:id/catalog/snapshot`, `POST …/sessions/:id/ops`,
`GET …/files/content|stat|raw`, `POST …/files/raw|content` (atomic write with
`baseUpdatedAt` conflict check + host approval).

**Operations / workspaces / groups / model / ui-control / import / cloud-mcp**

`GET /workspace/:id/events`, `POST …/engine/reload`, `GET /approvals`,
`POST /approvals/:id`; `POST /workspaces/local`, `PATCH
/workspaces/:id/display-name`, `POST /workspaces/:id/activate`,
`DELETE /workspaces/:id`; session-group CRUD + events; `GET|PUT
/workspace/:id/default-model`; `POST /experimental/ui-control/request`,
`GET …/pending?wait=1`, `POST …/:id/reply`; Claude Code import endpoints; cloud
MCP health/engine-refresh/reconcile.

**`server.ts` (additional)**

Anonymous/free Auto (`/anonymous-inference/*`), diagnostics agent-context,
workspace config/permissions/authorized folders/runtime-config, Den session
identity, cloud provider sync, managed policy (`/managed-policy*`), cloud
computer status/frame/interact, engine v2 preview (`/experimental/engine-v2-preview/*`),
session stop fence, opencode config, audit, plugins, skills, commands, export,
MCP (`/workspace/:id/mcp*`, managed MCP + OAuth callback), MCP apps
(`/mcp-apps/sandbox.*`, list/resolve/call/release), and static web UI
(`serveStaticUi`).

**Proxy mounts**

`/workspace/:id/opencode/*` (v1), `/workspace/:id/opencode2/*` (v2),
`/opencode/*` (active workspace), `/w/:id/opencode/*`, `/w/:id/*`.
`EnginePool` handles routing/rollover/standby/drain; `admitSessionCommand`
dedupes by message id/fingerprint; SSE fan-out
(`proxyEngineEventStreams`) merges `/event` and `/global/event` with a lease,
15 s heartbeat and 5 s establish timeout.

### 7.2 Auth, approvals, audit, policy

- `requireClient` (Bearer token → `TokenService.scopeForToken`), `requireHostToken`
  (`x-openwork-host-token`), `requireHost`, scope ladder
  `viewer < collaborator < owner`.
- `ApprovalService` (`src/approvals.ts`): manual/auto, 30 s default timeout.
- Token store `tokens.json`: hashed `owt_…` tokens with scopes/labels.
- Managed desktop policy (`managed-desktop-policy.ts`,
  `managed-policy-rules.ts`) gates `sync|shell|terminal|saved_command|file_write|
  engine_config|browser_external|model|webfetch|websearch|browser|extensions|
  settings|provider|workspace`.
- Audit JSONL at `<OPENWORK_DATA_DIR>/audit/<workspaceId>.jsonl`.

### 7.3 Extensions and OpenCode plugins

Extensions: registry `OPENWORK_EXPERIMENTAL_EXTENSION_ACTIONS`; built-ins
`openai-image-generation` (`status`, `image_generate`, model `gpt-image-2`) and
cloud uploads (`drive_upload_file`, `gmail_create_draft_with_attachments`,
Outlook draft permission; 4 MiB direct / resumable above); `drive-files.ts`
(`drive_pull_file`, `drive_file_status`, `drive_push_file`) with desktop
`driveFileApproval` callback.

Bundled OpenCode plugins (`src/opencode-plugins/`, shipped as `extraResources`):

`managed-policy*`, `openwork-chrome-devtools`, `openwork-computer-use`,
`openwork-extensions-preview(-steering)`, `openwork-capabilities-knowledge`,
`openwork-office-attachments`, `openwork-spreadsheets`,
`openwork-pdf-attachments`, `openwork-anthropic-adaptive-thinking`,
`openwork-anthropic-tool-schema`, `openwork-title-recovery`,
`openwork-gateway-quota(-v2)`, `openwork-provider-filters-v2`,
`openwork-provider-adapters`, `provider-safe-tool-schema`,
`openwork-mcp-results-v2`, `openwork-mcp-readiness-v2`,
`openwork-codemode-discovery-v2`, `openwork-visible-reasoning-v2`,
`openwork-auto-route-v2`, `openwork-context-v2`, `openwork-cloud-skills-v2`,
`openwork-agent-permissions-v2`, `openwork-session-groups`,
`openwork-ui-bridge`, plus helper libraries (`drive-file-tools`,
`gmail-attachment-fulfillment`, `workspace-file-destinations`,
`session-activity`, `agent-instruction-compose`, `opencode-stop-fence-client`,
`openwork-read-transport`).

### 7.4 Free Auto relay and PDF attachments

- `src/free-auto/`: `AnonymousInferenceService` (owns provider entry
  `owf_local_…`, base URL `http://127.0.0.1:<port>/anonymous-inference/v1`,
  task-activation window 15 min idle / 2 h max), settings/kill switches,
  bounded HTTP, strict Gateway status parsers, journey/analytics files.
- `src/pdf-attachments/`: `capabilities.ts` (per-model native PDF policy:
  Anthropic 32 MB/100–600 pages, OpenAI 32 MB, Gemini 20 MB inline/1,000 pages),
  `derive.ts` (text + page images into `.opencode/openwork/inbox/pdf-pages/`
  with `manifest.json`; limits 300 text pages, 20 eager rendered, 8/request,
  1568 px long edge, 1.5 MiB/page, 96 MiB memory budget), `pdfium.ts`
  (WASM page text/render).

### 7.5 Storage layout

| Data | Location |
|---|---|
| Server config | `~/.config/openwork/server.json` (`OPENWORK_SERVER_CONFIG`) |
| Tokens | `tokens.json` beside config (`OPENWORK_TOKEN_STORE`) |
| Env store | `~/.config/openwork/env.json` (`OPENWORK_ENV_STORE`) |
| Runtime SQLite | `runtime.sqlite` (`OPENWORK_RUNTIME_DB`) + derived files |
| Audit | `<OPENWORK_DATA_DIR>/audit/<workspaceId>.jsonl` |
| Engine registry | under runtime storage |
| Per workspace | `.opencode/opencode.json[c]`, `.opencode/openwork/` (inbox/outbox), `.opencode/skills`, `.opencode/commands`, `.opencode/plugins` |
| Managed engine | `~/.openwork/openwork-server/engines/` |

CLI:

```
openwork-server [web] [--config|--host|--port|--token|--host-token|--approval|
--approval-timeout|--opencode-base-url|--opencode-directory|--opencode-username|
--opencode-password|--workspace|--cors|--allowed-hosts|--read-only|--log-format|
--log-requests|--no-log-requests|--verbose|--version|--open|--no-bootstrap-token]
```

Build targets: `build` (tsc + bundled plugins + pdfium wasm), `build:bin(:all)`
(Bun cross-compiled binaries), `build:npm-bundle` (single ESM), `build:web-ui`.

---

## 8. `apps/review` — evidence viewer

Next 16 app (`@openwork/review-app`) that turns a review report into a browsable
evidence page and can launch fresh previews.

- `app/page.tsx`, `app/layout.tsx` — report viewer.
- `lib/providers.ts`, `lib/provider-status.ts` — choose Freestyle/Daytona provider.
- `lib/launch.ts`, `lib/preview-options.ts`, `lib/build-readiness.ts` — build and
  launch previews from a report checkpoint.
- `lib/sections.ts`, `lib/change.ts` — report sectioning and diff summaries.
- `proxy.ts`, `vercel.json` — hosting.
- Tests: `lib/*.test.ts` (`node --test`).

---

## 9. `packages/*` — shared libraries

Ordered as on disk. Every package is ESM; most publish source conditions for dev
and `dist/*` for production.

| Package | Purpose | Key exports |
|---|---|---|
| `automations` | Pure automation domain: contracts, schedules, lifecycle, occurrence identity, claim windows, engine adapter, due selection, proactive agent | `automationRevisionDigest`, `automationOccurrenceIdentity`, `canTransitionAutomation`, `selectDueAutomations`, `computeAutomationClaimDeadline`, `calendarTriggerMatches/Occurrences`, `decideAgentDelivery`, `agentWakePrompt`, `parseAgentReply`, `detectCalendarWakes`, `createFakeAutomationEngineAdapter`, `verifyAutomationRepositoryConformance` |
| `browser-tabs` | Framework-free browser tab ownership/surfacing policy, CDP viewport recipes | `createBrowserTabRegistry`, `backgroundTabEmulationCommands`, `agentViewportEmulationCommands`, `agentViewportFor`, `fitAgentViewport`, `browserTabsForSession`, `SHARED_OWNER_KEY` |
| `calendar` | Time/DST helpers, Google/Outlook adapters over Den routes, automation blocks, layout, formatting, TanStack hooks | `calendarRange`, `zonedTimeToInstant`, `createCalendarAdapter`, `readWindowed`, `layoutOverlappingBlocks`, `buildAutomationCalendarItems`, `readRunsInRange`, `useRunsInRangeQuery`, `useMeetingsQuery` |
| `codemode` | Confined Effect-native JS interpreter over schema-described tools (vendored from OpenCode, OpenAPI removed) | `CodeMode.make/execute`, `Tool.make`, `WorkflowGraph.analyze`, `toMermaid`, diagnostics/limits, sandbox value types |
| `computer-use` | Shared computer + browser control: native helpers, X11/Windows drivers, cloud composition, bounded UI programs | `createComputerControl`, `createRemoteComputerAdapter`, `createX11Driver`, `createWindowsDriver`, `createBrowserTaskHost`, `createBrowserDemonstration`, `createCloudComputer`, `runComputerProgram`, `COMPUTER_TOOLS` |
| `connect-link` | Connect-link claims/URL policy and Node Ed25519 JWS | `connectLinkClaimsSchema`, `buildConnectDeepLink`, `buildConnectExchangeDeepLink`, `signConnectLinkToken`, `verifyConnectLinkToken`, `generateConnectLinkKeyPair` |
| `daytona-evidence` | Evidence worlds, checkpoints and reviewer previews on Daytona VMs | `DaytonaApi`, `prepareEvidenceWorld`, `launchDaytonaEvidenceWorld`, `start/openDaytonaCheckpoint`, `build/launchDaytonaPreview`, `cleanupDaytonaEvidence` |
| `documents` | Connected-document browser + Google Drive/OneDrive adapters + Office/Collabora engines | `googleDriveProvider`, `microsoftOneDriveProvider`, `combinedDocumentsProvider`, `googleDocumentsEditor`, `officeEditor`, `openExcel`, `patchExcel`, `openWord`, `patchWord`, `createCollaboraService`, `DocumentsBrowser` |
| `email` | React Email templates + Resend/SMTP/dev transports + read-only verification | `sendEmail`, `renderEmailTemplate`, `emailSubjects`, `verifyEmailTransport`, `EmailSendError` |
| `enterprise-mcp-client` | Server-side remote MCP client with full OAuth (DCR, PKCE, refresh), catalogs, deadlines | `createEnterpriseMcpClient`, OAuth provider, requirements discovery, resource/tool catalog bounds, typed errors |
| `enterprise-mcp-mock-server` | Deterministic OAuth+MCP mock with one canonical fault per handshake phase | `createEnterpriseMcpMockServer`, `probeEnterpriseMcpMockServer`, profiles, fault catalog, scenario schemas |
| `evidence-provider` | Provider selection + checkpoint/review contracts | `evidenceProviderFromEnv`, `EVIDENCE_PROVIDERS`, `parseEvidenceCheckpoint`, `ReviewPreviewProvider`, `notReadyReviewProvider` |
| `features` | Single feature registry + resolution rules | `FEATURES`, `FeatureKey`, `resolveFeature(s)`, `parseFeatureEnvironment`, `featureDocsUrl`, `mapFeatures` |
| `free-auto` | Free Auto contract: routes, headers, proofs, PoW, accounting, version policy | `DESKTOP_FREE_*`, `desktopFreeProofMessage`, `solve/verifySessionPow`, `startSessionPow`, `freeUsageAmount`, `parseInstallRamp`, `desktopFreeVersionError` |
| `freestyle` | Freestyle VM previews/evidence/checkpoints/runtime assets + build cache layers | `client`, `launchPreview`, `deletePreview`, `ensureSnapshot`, `ensureEvidenceSnapshot`, `startEvidenceCheckpoint`, `freestyleReviewProvider`, `planCleanup`, controller assets |
| `headless-threads` | Typed workflow over the OpenCode SDK through the workspace proxy (no rendering) | `createHeadlessThreadClient`, `waitForThread`, `getThreadSnapshot`, `getThreadPending`, `answerThread`, `abortThread`, `exportTranscript`, `latestStep` |
| `install-config` | Installer/onboarding config schemas + filename/link parsing | `installConfigSchema`, `desktopBootstrapConfigSchema`, `parseInstallerFilenameTag`, `installConfigUrlFor`, `parseInstallLinkInput` |
| `managed-deployments` | Customer-cloud deployment contract, lifecycle, health, identity proofs, launch commands | `managedDeploymentInputSchema`, `summarizeHealth`, `validateEventTransition`, `verifyAwsIdentity`, `quickCreateUrl`, `verifyGcpIdentity`, `cloudShellCommand` |
| `mcp-apps` | First-party MCP Apps as single-file HTML bundles (connection action app) | `mountMcpApp`, `connectionResultSchema`, `ConnectionView`, `callTool`, `openLink` |
| `opencode-plugin` | OpenCode v2 plugin: Cloud sign-in, org models + MCP on every start, desktop provider bridge, remote-session runner | `createPlugin`, `signInMethods`, `mintMcpToken`, `fetchGatewayInventory`, `createDesktopProviderPlugin`, `subscribeInventory`, `createRemoteRunnerController`, `acquireRunnerOwnership` |
| `openwork-bootstrap` | Agent-first CLI: install CLI/app, doctor, device login, cloud onboard/claim, Claude migration | `openwork-bootstrap install/doctor/login/logout/cloud/migrate` (`bin/openwork.mjs`) |
| `openwork-ui-mcp` | stdio MCP server exposing app context + semantic UI control via the desktop bridge | `ui_context`, `ui_snapshot`, `ui_list_actions`, `ui_execute_action`, `ui_query`, `ui_command`, `ui_status`, resource `openwork://context/current` |
| `paths` | Cross-platform config/OpenCode/db/cache paths, Windows env handling | `openworkConfigDir`, `openworkServerConfigPath`, `opencodeDataDirs`, `opencodeDbCandidates`, `desktopBootstrapPath`, `envKey/setEnv/mergeEnv`, `normalizeWorkspaceRootPath` |
| `presentation` | Remotion video components (browser chrome, recorded frames, download toast) | `BrowserFrame`, `DownloadToast`, `RecordedBrowser`, `recordingFromCapture`, `frameAt` |
| `remote-sessions` | Dependency-free durable offload core + remote-session wire transport | `createSessionRunner`, `createRemoteSessionTransport`, protocol parsers, journal/receipt bounds, `stableMessageId` |
| `review` | Review report schema + local/Vercel Blob storage | `reviewSchema`, `summarizeReview`, `uploadReview`, `readReview(Asset)`, `designReviewFileSchema` |
| `sandbox` | One sandbox contract (compute, exec, files, endpoints, storage, blocks, lifecycle) | `SandboxProvider`, `ensure`, `ensureRunning`, `destroyScope`, `sandboxName`, `instrument`, `SandboxError`, testing conformance |
| `sandbox-daytona` | Daytona adapter (sessions, volumes, signed previews, memory snapshots) | `createDaytonaProvider`, `createDaytonaClient`, `mapDaytonaState`, `memorySnapshots`, `classifyDaytonaError` |
| `sandbox-differently` | Differently control-plane adapter (policy-placed sandboxes) | `createDifferentlyProvider`, `differentlyHealth`, `differentlyLifecycle`, `differentlyError` |
| `sandbox-freestyle` | Freestyle VM adapter (memory-preserving pause, snapshots) | `createFreestyleProvider`, `freestyleError` |
| `sdk` | Generated Den API client | `createDenClient`, `DenClientConfig` (generated code in ignored `src/gen/**`) |
| `types` | Shared wire/domain contracts (Zod) across all surfaces | `desktop-ipc`, `automations`, `automation-schedule`, `mcp-app`, `openwork-affordance`, `openwork-context`, `workflows`, `den/*` (policies, gateway, permissions, diagnostics, Workbot, …) |
| `ui` | Shared React primitives, provider icons, secret input, Paper shaders, download card, dictation | `ProviderIcon`, `OpenWorkMark`, `SecretRevealControls`, `PaperMeshGradient`, `StaticSeededGradient`, `DownloadOpenWorkCard`, `useNativeDictation`, `DitheredOnboardingShell` |
| `workbook` | Bounded `.xlsx` + OOXML ZIP/XML reading/writing (Node/Bun/browser) | `openXlsxWorkbook`, `writeXlsxWorkbook`, `listZipEntries`, `readZipEntryData`, `buildZip`, `parseRange`, `cellInputFromText`, `unsafeFormulaReason` |
| `world` | Script-world runtime (`server()`, `app()`, `appWeb()`, `hold()`, seeds, receipts) | world catalog/seeds, headless web launcher, detach/attach lifecycle |

`packages/docs/` (Mintlify site: `docs.json`, `start-here`, `ai-gateway`, `cloud`,
`self-host`, `desktop-app`, `model-context-protocol`, `slack`, `integrations`,
`dashboards`, `changelog.mdx`) is documentation only, not a workspace package.

---

## 10. `ee/` — the enterprise control plane

### 10.1 `den-api`

**Runtime** — Hono 4.13 on `@hono/node-server`, `hono-openapi` + Swagger UI,
MCP SDK + `@hono/mcp` StreamableHTTPTransport, Better-Auth 1.7 with plugins
(api-key, cimd, oauth-provider, scim, sso, deviceAuthorization, emailOTP, jwt,
organization), Zod 4 validation, OpenTelemetry + Sentry, Stripe, ioredis,
zxcvbn, botid, Effect, undici, sharp.

Entry chain: `src/main.ts` → `src/server.ts` → `src/app.ts` (`export default app`).

**Middleware order** — observability → requestId (TypeID) → response-header
sanitizers/HSTS/nosniff → telemetry error sanitizer → operational error
normalizer → access log → inventory revision → error handler → CORS (special-case
for `/v1/auth/desktop-handoff/exchange`; org-approved web origins from DB, 30 s
cache, fail-closed) → session → audit capture → `/v1/*` scope preclaim.

**Route registration** — each domain exports `registerXxxRoutes(app)`; every
handler declares `describeRoute(...)` plus one access marker from
`src/middleware/route-access.ts` (deny-by-default, enforced by
`scripts/check-audit-route-coverage.ts`):

`publicRoute`, `tokenRoute`, `signedWebhookRoute`, `delegatedRoute`,
`authenticatedRoute`, `userSessionRoute`, `adminRoute`, `orgMemberRoute`,
`orgRoleRoute`, `orgPermissionRoute` / `requireOrgPermission`,
`cloudTransportRoute` / `cloudTransportReadRoute`.

`registerOrgRoutes` composes ~45 sub-registrars and mounts a legacy proxy:
`/v1/orgs/:orgId/*` → rewrites to `/v1/*` with `x-openwork-legacy-org-id`.

**Endpoint groups** (≈496 explicit routes; full inventory in §12):

system/metadata · auth/OAuth/SCIM/SSO/device · `/v1/me` · orgs/invitations/
sandbox/bootstrap · members/teams/roles/permissions/API keys/desktop policies ·
LLM providers (device credentials) · inference providers + gateway usage limits ·
plugins/marketplaces/config-objects/connectors · MCP connections · automations +
runners + remote sessions · calendar via Google/Microsoft capability routes ·
documents/WOPI · cloud/workers/managed deployments/headless/Workbot ·
billing/telemetry/diagnostics/admin/webhooks/email/deprecated/dev ·
workflows/apps/artifact views/library.

**Auth/session** — accepts Better-Auth cookies (`openwork-den.session_token`,
`__Secure-…`, legacy names), `Authorization: Bearer <session-token>`, or
`x-api-key` (`den_…`). MCP opaque tokens use `ow_mcp_at_` / `ow_mcp_rt_`.
Internal MCP principals use an HMAC header with a per-process random secret
(60 s TTL). Sensitive writes require recent reauth (`src/privileged-session.ts`).

**OpenAPI** — `openapi: "3.1.0"`, document security
`[{denApiKey: []}, {bearerAuth: []}]`, ~40 tags, named security schemes,
`withExplicitOperationSecurity()`. `scripts/generate-openapi-snapshot.ts` writes
`packages/docs/openapi.json` via `publicOpenApiDocument()` (fills response
descriptions, drops `hide`, excludes `Internal`, prunes orphan schemas).

**Provisioning** — `workers/provisioner.ts` (legacy `render`/`stub`), vanity
domains, provisioning deadline/heartbeat/reconciler, GitHub sync;
`workers/cloud-runtime.ts` registers Daytona with
`createCloudRuntimeOrchestrator`.

**Seeds/scripts** — `seed-demo-org.ts` (Acme Robotics: users, teams, plugins
from `anthropics/knowledge-work-plugins`, invites, subscriptions, grants;
`--reset`, `--automations`), `seed-demo-automations.ts`, OpenAPI snapshot,
desktop-policy backfill, skills→plugins migration, audit coverage, dry-runs.

### 10.2 `den-db`

- `src/schema.ts` → `src/schema/index.ts` (40+ modules incl. `sharables/`).
- `src/columns.ts` — `denTypeIdColumn`, `encryptedColumn`/`encryptedTextColumn`/
  `encryptedMediumTextColumn`, `compatJsonColumn`, `mediumBlobColumn`, `timestamps`.
- `src/client.ts` — MySQL (`mysql2`) or PlanetScale serverless + transient retry.
- **Encryption**: AES-256-GCM, key = SHA-256(`DEN_DB_ENCRYPTION_KEY`) (≥32 chars),
  format `enc:v1:<iv>.<tag>.<ciphertext>`; used for gateway OAuth secrets,
  provider credentials, gateway keys, OAuth code verifiers, artifact view source.
- **Migrations**: edit schema → `db:generate` (drizzle-kit, MySQL, out `./drizzle`)
  → `db:push` (dev) or `db:migrate` (adds `ensure-schema-repairs` and
  `reconcile-permissions`) → production `db:bootstrap`. 175+ SQL files
  (`0001…0174_remote_session_answers.sql`), snapshots in `drizzle/meta/`.
  CI: `den-db-check.yml` (generate must match committed migration),
  `den-db-migrate.yml`.

### 10.3 `den-web`

Next 16 App Router, React 19, Tailwind 4, Base UI, TanStack Query, cmdk,
recharts, PostHog, Sentry/OTel.

- Route groups: `app/(den)/…` (auth, onboarding, workspace), `app/admin/…`
  (platform admin), plus `/connect`, `/gateway/connect`, `/mcp`, `/sso`.
- Server routes: `/api/auth/[...path]` (Better Auth compatibility proxy),
  `/api/den/[...path]` (307 to direct API origin), `/api/browser/v1/[...path]`,
  `/api/auth/{login-options,sso-resolve,desktop-handoff,clear-session-cookie}`,
  `/api/{health,ready,runtime-config}`, `.well-known` OAuth metadata proxies.
- Pages: `/`, `/setup`, `/organization`, `/claim`, `/workspace-claim`,
  `/join-org`, `/join-sandbox`, `/device`, `/install`, `/reset-password`,
  `/reauth/{complete,desktop}`, `/workbot`; `/dashboard/*` member + admin
  workspace console (audit logs, automations, model connections, my bot, scim,
  sso, web, your connections, library, plugins, programs, workflows, AI gateway,
  analytics, api keys, billing, brand appearance, custom LLM providers,
  deployments, desktop policies, diagnostics, gateway providers, integrations,
  manage members, marketplaces, mcp connections, onboarding, org settings,
  permissions, script runs, skills, tool tester, workbot settings, workflow runs);
  `/admin/*` (features, free-auto, opportunities, organizations, sandbox orgs,
  security, services, users).
- Auth: `DenFlowProvider` orchestrates sign-in/up, social OAuth, org selection,
  desktop handoff, workspace claim, reauth, PostHog identity. Storage keys
  `openwork:web:auth-token` and pending signup/intent keys. API origin is the
  matching `api.*` origin; Den Web signs client IP for the API
  (`_lib/signed-client-ip.ts`).

### 10.4 `gateway` (inference)

Hono app; routes: free guest Auto, proxy (OpenWork Models), webhooks, rollups.

- `GET /health`, `/ready`, `/auto-router/status`, `/models/api.json`,
  `POST /internal/rollups/run` (admin token), `POST /webhooks/openrouter`
  (webhook secret).
- Proxy: `inferenceAuth` accepts `ow_inf_` keys via multiple header/query forms
  (rejects ambiguity); `GET /api/v1/models`, `POST /api/v1/chat/completions`
  (and `/responses`, `/messages` for `ow_gw_` keys). Preflight covers managed
  models policy, inference enabled, free Auto routing, allowance buckets.
  Write-ahead request log with 30 s start deadline → 503 if unavailable.
  Streaming relay with per-protocol usage parsers (openai chat/responses,
  anthropic, google, bedrock converse), early response heartbeat, durable usage
  write queue, rollups, task/capability analytics.
- Org provider gateway (`src/gateway.ts`): `/api/v1/models` as `gwm_…` aliases,
  `POST /api/v1/{messages,chat/completions,responses}` routed by body model,
  `ALL /api/v1/providers/:id/*` passthrough. Protocol families: anthropic,
  openai, mistral, azure, openai_compatible, google, google_vertex,
  google_vertex_anthropic, bedrock, bedrock_mantle, microsoft_foundry.
  Credentials: OAuth refresh, GCP service-account JWT, AWS SigV4 re-signing.
  Auto Router (`openwork-auto`) asks Jev once per turn, caches choice, rewrites
  request to the chosen model protocol, adds `x-openwork-auto-*` headers.
- Free Auto (`src/free/*`): proof-of-work + signed desktop proof, anonymous
  identity, allowance/capacity/meter/settlement, `/api/anonymous*` always 404.
- Recording: `gateway_request_logs` (write-ahead → finalized),
  `gateway_usage_rollups`, `inference_usage_ledger_*`, `capability_usage_*`.

### 10.5 `den-gateway`

Per-instance browser edge: `/__gw/health|ready`, MCP app sandbox assets,
`/api/den/*` → Den API proxy, and a catch-all that resolves the member's cloud
instance via `POST {DEN_API_BASE}/v1/cloud/gateway/resolve` (cached 15 s),
injects `Authorization: Bearer <clientToken>` + `x-openwork-host-token`, and
proxies instance namespaces (`/workspace/…`, `/opencode/…`, `/files`, `/w/`,
`/tokens`, `/env`, `/approvals`, `/runtime`, `/experimental`, `/voice`,
`/cloud-computer/`) — otherwise serves static web assets.
`workspace_not_ready` → 503 + `Retry-After: 5`. Logs hash bearer tokens.

### 10.6 `headless-runner`

One Node process (or Cloudflare "celld") running many conversations:
model via AI Gateway, tools via OpenWork MCP `/mcp/agent` with per-turn member
tokens, files as per-session SQLite rows (no host FS, no shell unless
`computer:true`).

Routes under `/v1` (Bearer `HEADLESS_API_TOKEN`): models, model probe, sessions
create/list/get/put/delete/export/import, turns (send/delete/abort), events (SSE +
WebSocket), files/content/status, saved files + previews, owner split, desktop
operations. Turn statuses `queued|running|completed|failed|interrupted|aborted`;
error codes `model_credentials_missing`, `mcp_unavailable`, `model_http_<status>`,
`turn_timeout`, `max_steps_exceeded`, `stuck_repeating`, `output_limit`,
`runner_restarted`, `credentials_refresh`, `step_crash_loop`, `step_state_invalid`,
`memory_unavailable`.

Storage seals old turns into blob segments (`src/storage/*`), keeping hot SQLite
bounded; a Den index outbox reports content-free totals to
`/v1/internal/headless/index`. Tools: MCP tools as-is, file tools, saved-file
tools, `bash`/`look`/`desktop` (computer), `react`, `start_task`/`stop_task`,
`open_document`.

Key limits: `HEADLESS_MAX_CONCURRENT_TURNS=32`, `HEADLESS_MAX_OUTPUT_TOKENS=16384`,
`HEADLESS_CREDENTIAL_REFRESH_MS=50 min`, `HEADLESS_CONTEXT_CHAR_BUDGET=400k`.

### 10.7 Headless protocol / computer / Workbot

- `headless-protocol` — typed client (`createHeadlessRunnerClient`) over
  sessions/turns/events/files/desktop/models, wire schemas, Workbot routing ids
  (`hs_wb_…`, `wb:<hash>`, `hs_wbs_…`).
- `headless-computer` — `Computers` (one Linux computer per conversation;
  `/workspace/files`, `/workspace/out`, 5 min idle pause, `bash`/`look` tools),
  `Desktop` (browser/computer views, carried state), providers
  (Freestyle/Daytona/Differently gateway), screencast, viewer tickets.
- `workbot-server` — one durable headless thread per member shaped into the page
  conversation (`buildWorkbotTurns`, `splitSuggestions`, `toWorkbotPageEvent`,
  send/retry/edit/stop, files, previews, greeting, session-cell routing).
- `workbot-ui` — `<WorkbotScreen host={…} />` plus chat, composer, files,
  preview, computer/screencast, calendar, documents, workspace, model picker,
  command palette, connections, teaching, activation, discard recovery.
- `workbot` app — sealed-cookie auth (`createSealer`, `__Host-workbot`), Den OAuth
  discovery (`openwork-workbot`, PKCE, scopes `openid profile email offline_access
  mcp:read mcp:write`), routes `/v1/workbot/*`, calendar, uploads (100 MB),
  rate limit 30 messages / 10 min, run token 1 h, SSE 170 s + 15 s keep-alive.

### 10.8 Other EE packages/apps

| Item | Summary |
|---|---|
| `cloud-runtime` | `createCloudRuntimeOrchestrator` (provision/wake/stop/deprovision/flushCheckpoint/inspect/recordActivity/refreshEndpoint/portEndpoint), DNS-safe instance names as idempotency keys, stores, bootstrap/checkpoint scripts, conformance helpers |
| `den-admin-mcp` | stdio MCP (`den_admin_version`, `den_overview`, `den_growth`, `den_retention`, `den_company_users`, `den_users_search`, `den_org_overview`, `den_query` — guarded SELECT only); also served at Den `/mcp/admin` |
| `telemetry-contracts` | Browser-safe Zod ingest/dimension/analytics schemas |
| `telemetry` | Ingest/dimension/analytics implementations writing `telemetry_event` / `telemetry_session_dimension` |
| `utils` | TypeIDs (`createDenTypeId`), `denUrls`, inference egress SSRF guard, gateway routing/alias, bearer key hashing (`ow_gw_`, `ow_inf_`), free-inference HMAC tags, provider-test/client-IP signatures, AWS SigV4 + Identity Center, Entra PKCE, Bedrock/LiteLLM catalogs, observability backend selection, SKILL.md frontmatter |
| `landing` | Next 15 marketing site + agent discovery (`/.well-known/mcp.json`, `mcp/server-card.json`, `agent-skills/*`, `auth.md`), install scripts, download platform routes, Plain feedback, BotID |
| `diagnostics` | MCP compatibility endpoint + dashboard; tools `diagnostics_connectivity_check`, `diagnostics_authorization_check`, `diagnostics_reset_authorization`; fault-injecting Connect debug proxy; Redis-backed history |
| `enterprise-mock-lab` | Loopback-only control plane for the mock server; constant-time login, CSRF, CSP, 64 KiB body cap; `/api/v1/instances`, scenario updates, actions `start|stop|reset|probe|delete` |

### 10.9 Desktop ↔ Den contract

- Base URL: `VITE_DEN_BASE_URL` or `https://app.openworklabs.com`; API origin is
  the deterministic `api.` sibling (or same-origin `/api/den` proxy, gateway
  origin, or a build pin). Storage keys `openwork.den.baseUrl`,
  `openwork.den.authToken`, `openwork.den.sessionOrigin`,
  `openwork.den.activeOrgId/Slug/Name`, `openwork.den.desktopConfig:<org>`.
- Headers: `x-openwork-org-id`, `x-openwork-legacy-org-id`, automation
  capability headers.
- Sign-in handshake and endpoint list: see §4.6.
- Open-core boundary: MIT outside `ee/`; `ee/**` is the EE licence (source-
  available; free ≤5 users, 30-day evaluation, free dev/test; converts to MIT
  after 2 years). DCO outside `ee/`, CLA inside `ee/`.

---

## 11. Data model

`ee/packages/den-db` defines **190 tables**. Grouped:

**Auth / identity / OAuth / SCIM / SSO** (`schema/auth.ts`)
`user`, `session`, `account`, `verification`, `apikey`, `jwks`, `oauthClient`,
`oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthResource`,
`oauthClientResource`, `oauthClientAssertion`, `deviceCode`, `scim_provider`,
`scim_sync_event`, `sso_provider`, `sso_connection`, `external_identity`.

**Org / membership / teams / bootstrap** (`schema/org.ts`, `teams.ts`)
`organization` (slug, allowed_email_domains, desktop_app_restrictions,
team_membership_revision), `organization_brand_asset`, `member` (unique
org+user), `invitation`, `workspace_bootstrap`, `workspace_claim`,
`workspace_claim_code`, `install_link`, `organization_role`,
`desktop_handoff_grant`, `desktop_connect_grant`, `team` (unique org+name,
org+external_key; `grants_organization_admin`), `team_member`,
`organization_web_origin`, `sandbox_organization`, `org_subscriptions`
(inference|seat|web|enterprise, Stripe fields).

**Permissions / policy / features**
`permission_set`, `permission_set_permission`, `permission_set_team`,
`agent_permission_policy`, `agent_permission_setting`, `desktop_policy`,
`desktop_policy_member`, `desktop_startup_report`, `org_default_model`,
`org_prompt`, `org_prompt_access`, `organization_feature`, `feature_rollout`,
`feature_change`, `member_feature`, `feature_usage`,
`organization_benefit_setting`, `organization_grant`, `organization_grant_usage`.

**Inference / gateway accounting**
`inference_keys`, `inference_org_limit_policies`,
`inference_org_usage_buckets`, `inference_org_upstream_provider_keys`,
`inference_usage_ledger_entries`, `inference_usage_ledger_bucket_charges`,
`gateway_request_logs`, `gateway_rollup_lock`, `gateway_usage_rollups`,
`anonymous_inference_identities`, `anonymous_inference_rate_buckets`,
`anonymous_inference_usage(_buckets)`, `desktop_free_proof_nonces`,
`inference_free_usage(_buckets)`, `gateway_usage_limit_policy|entry|assignment`,
`gateway_usage_subject|tracking|bucket|consumption_event|quarantine|bucket_charge`,
`gateway_usage_reset_request`, `gateway_usage_audit`, `free_auto_limit_events`,
`free_auto_purchases`, `models_analytics_settings`, `models_analytics_event`,
`capability_usage_event|rollup_lock|rollups`.

**Gateway providers (server-held credentials)**
`gateway_providers` (provider_config, settings, credential_mode, encrypted OAuth
client secret, status), `gateway_provider_models`, `gateway_keys`
(`ow_gw_`, encrypted key + hash + prefix), `gateway_model_groups`,
`gateway_model_group_models`, `gateway_credential_sets`,
`gateway_provider_credentials` (subject org|member, encrypted secret, expiry,
refreshing_until, scopes, last_error), `gateway_provider_access`
(audience `organization` | `team:<id>` | `member:<id>` + model_group +
credential_set, check constraint), `gateway_provider_oauth_states`,
`gateway_litellm_issued_keys`.

**LLM providers (device-delivered)** — `llm_provider`, `llm_provider_model`,
`llm_provider_access`, `llm_provider_member_credential`.

**Plugins / marketplaces / connectors** (sharable)
`config_object`, `config_object_version`, `plugin`, `marketplace`,
`marketplace_plugin`, `marketplace_access_grant`, `plugin_config_object`,
`config_object_access_grant`, `plugin_access_grant`, `connector_account`,
`connector_instance`, `connector_instance_access_grant`, `connector_target`,
`connector_mapping`, `connector_sync_event`, `connector_source_binding`,
`connector_source_tombstone`.

**Capabilities / external MCP**
`org_oauth_client`, `connected_account`, `external_mcp_connection` (url,
authType, kind, toolPolicy, exposeDirectly, credentialMode, encrypted
key/tokens, requestHeaders, readiness, oauthIssuerReviewRequiredAt),
`external_mcp_connection_access_grant`, `plugin_mcp_requirement_binding`.

**Automations / remote sessions / Workbot**
`automation`, `automation_revision`, `automation_runner`, `automation_run`,
`automation_runner_notification`, `automation_run_event`,
`remote_session_command`, `remote_session_request`, `agent_instance`,
`agent_check`, `agent_member_check`, `agent_delivery`,
`slack_assistant_installation|identity|thread|event|oauth_state|run_token|
desktop_handoff`.

**Workflows / artifacts / headless / cloud**
`workflow_run`, `artifact_view`, `dashboard_app`, `artifact_view_revision`
(React/CSS source, compiled HTML, CSP, digests), `remote_mcp_app`,
`headless_resume_grant`, `headless_resume_revocation`, `headless_session_index`,
`worker`, `worker_instance`, `daytona_sandbox`, `cloud_runtime_instance`,
`worker_token`, `worker_bundle`, `audit_event`, `managed_deployment`,
`managed_deployment_run|event|health`.

**Other** — `telemetry_event`, `telemetry_session_dimension`, `temp_file`,
`rate_limit`, `admin_allowlist`, `admin_metric_snapshot|refresh_lease`,
`account_follow_up(_action)`, `lifecycle_email`,
`organization_diagnostic_credential`, `mcp_registration_status|event`,
`scim_group(_member|_role|_role_grant)`, `scim_user_tombstone`, `audit_policy`,
`audit_state`, `audit_operation(_step)`, `audit_event_resource`,
`audit_usage_fact`, `platform_audit_event`.

---

## 12. API and MCP surfaces

### 12.1 Den API (selected groups)

| Group | Representative paths |
|---|---|
| System | `/`, `/health`, `/ready`, `/openapi.json`, `/docs`, `/v1/app-version`, `/v1/features`, `/v1/install-config`, `/v1/install/:platform`, `/v1/org/inventory-revision`, `/v1/brand-assets/:org/:kind/:version` |
| Auth | `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`, `/.well-known/oauth-protected-resource[/mcp,/mcp/agent,/mcp/admin]`, `/api/auth/oauth2/authorize`, `/api/auth/oauth2/register`, `/v1/auth/login-options`, `/v1/auth/bootstrap/{status,verify}`, `/v1/auth/desktop-handoff[/exchange,/status]`, `/v1/auth/device/:userCode`, `/v1/auth/device/decision` |
| SCIM / SSO | `/api/auth/scim/v2/{Users,Groups,Schemas,ResourceTypes}`, `/api/auth/scim/*`, `/v1/sso/*`, `/v1/scim/*`, `/v1/orgs/sso/*` |
| Me | `/v1/me`, `/v1/me/{orgs,invitations,desktop-config,prompts,activation,agent,library,plugin-access}`, `POST /v1/me/active-organization`, `PATCH /v1/me/profile` |
| Org | `/v1/org`, `/v1/orgs/invitations/*`, `/v1/invitations*`, `/v1/bootstrap/*`, `/v1/org/{activity,diagnostics,brand-assets,prompts,default-model,auto-router,automation-settings,workbot-settings,web-origins,feature-usage}`, `/v1/audit/*` |
| Members/teams | `/v1/members/:id/{role,permissions,transfer-ownership}`, `/v1/teams*`, `/v1/permissions/*`, `/v1/api-keys*`, `/v1/agent-permissions*`, `/v1/desktop-policies*` |
| LLM providers | `/v1/llm-provider-catalog`, `/v1/llm-providers*` (incl. `my-credential`, `member-credentials`, `access`, `connect`, `test-connection`) |
| Inference | `/v1/inference*`, `/v1/inference-providers*` (providers, access-grants, model-groups, credential-sets, models, oauth/*, litellm, migrate-from-llm-provider), `/v1/gateway/usage-limit-*` |
| Plugins/marketplaces | `/v1/config-objects*`, `/v1/plugins*`, `/v1/resolved-plugins`, `/v1/marketplaces*`, `/v1/resources*`, `/v1/connector-*`, `/v1/connectors/github/*`, `/v1/webhooks/connectors/github` |
| MCP connections | `/v1/mcp-connections*` (check, credential-prompt, connect/start, connect/callback, mcp-apps, tools, tool-policy, tools/call, discover, readiness-checks, resolve, presets, oauth/*), `/v1/mcp-apps` |
| Automations | `/v1/automations*`, `/v1/automation-runs*`, `/v1/automation-runners*`, `/v1/automation-runner/*`, `/v1/cloud-automations`, `/v1/session-runners/*`, `/v1/remote-session-*`, `/v1/remote-sessions/*`, `/v1/integrations/slack/*` |
| Google/Microsoft | `/v1/capabilities/google-workspace/*` (calendar, drive, gmail), `/v1/capabilities/microsoft-365/*` (calendar, drive, sites, mail, teams), `/v1/direct-uploads/*`, `/v1/direct-downloads/*`, `/v1/documents/*` (incl. WOPI) |
| Cloud/workers | `/v1/cloud/instance[/retry,/update]`, `/v1/cloud/gateway/resolve`, `/v1/workers*`, `/v1/managed-deployments`, `/v1/headless/*`, `/v1/workbot/*` |
| Billing/telemetry | `/v1/billing*`, `/v1/telemetry/ingest`, `/v1/telemetry/{adoption,analytics,dimensions}`, `/v1/diagnostics/*`, `/v1/admin/*`, `/v1/webhooks/stripe`, `/v1/email/unsubscribe` |
| Workflows/apps | `/v1/workflows*`, `/v1/codemode-scripts*` (legacy aliases), `/v1/apps*`, `/v1/artifact-views/*`, `/v1/library-usage*` |

### 12.2 MCP surfaces

| Transport | Path | Contents |
|---|---|---|
| Rich catalog | `ALL /mcp` | one tool per OpenAPI operation + `search_capabilities` |
| Agent minimal | `ALL /mcp/agent` | `search_capabilities`, `execute_capability`, `execute_capability_script`, skill tools (`create_skill`, `update_skill`, `list_skills`, `get_skill`), `render_workflow_artifact`, `connection_status`, app builder (`prepare_app`, `create_app`, `read_app`, `update_app`, `save_artifact_view`), namespaces `run-workflow`, `open-app`, `remote-session`, `openwork-bot` |
| Platform admin | `ALL /mcp/admin` | read-only analytics (allowlisted admins) |
| Per-connection | `ALL /mcp/agent/servers/:connectionId` | one external MCP server projected as its own endpoint |
| Compat proxy | `ALL /mcp/connections/:connectionId` | bounded `search_capabilities`/`execute_capability` or direct tools |

Scopes: `DEN_MCP_READ_SCOPE`, `DEN_MCP_WRITE_SCOPE`, `DEN_MCP_APP_HOST_SCOPE`.
Tool names are capped at 49 characters (Bedrock's 64 minus client prefix).

### 12.3 openwork-server (local)

See §7.1. Canonical mounts: `/workspace/:id/opencode/*` (v1),
`/workspace/:id/opencode2/*` (v2), `/opencode/*`, `/w/:id/*`.

### 12.4 Desktop bridge

See §6.2 (`openwork:desktop` commands, `openwork:terminal:*`,
`openwork:browser:*`, updater/recovery channels).

### 12.5 openwork-ui-mcp

`openwork://context/current` plus tools `ui_context`, `ui_snapshot`,
`ui_list_actions`, `ui_execute_action`, `ui_query`, `ui_command`, `ui_status`.
Discovery file `openwork-ui-control.json`, bearer token, 2 s cache / 5 s timeout.

---

## 13. Infrastructure, packaging, release

### 13.1 Terraform (`infra/terraform/`)

One contract, native modules, plus self-host:

- `modules/openwork-aws-ecs` — ECS Fargate (Den API 8788, Den Web 3005), one
  migration task observed by Lambda, RDS MySQL 8.4, optional ElastiCache Redis,
  ALB/ACM/Route53, Secrets Manager, CloudWatch, optional headless/Workbot/Web.
- `modules/openwork-gcp-cloud-run` — Cloud Run services, Cloud SQL, LB,
  migration job.
- `modules/openwork-azure-container-apps` — Container Apps, database, domain,
  migration job with AzAPI terminal observer.
- `modules/openwork-self-host` — baseline.
- Rules: one migration step before rollout (replicas never migrate), digest-pinned
  images, verified DB TLS, least privilege, deletion protection on by default,
  `init/validate/test` on Terraform and OpenTofu ≥1.11.

### 13.2 Managed deployments (`infra/managed-deployments/`)

Customer-cloud installers: AWS (CloudFormation approval + CodeBuild runner +
retained encrypted state + Lambda health agent) and GCP (Cloud Shell approval +
impersonated Terraform + Cloud Run health job). Azure unsupported here.
Release bundles are checksummed/pinned; state stays customer-owned; health agent
reports every 5 min (Operational/Degraded/Down/Not reporting). Feature switch
`managedDeployments` is cloud-only and off by default.

### 13.3 Docker (`packaging/docker/`)

`Dockerfile` (host), `Dockerfile.den`, `Dockerfile.den-web`, `Dockerfile.gateway`,
`Dockerfile.den-gateway`, `Dockerfile.headless-runner`, `Dockerfile.workbot`,
`Dockerfile.microsandbox`; compose stacks for dev, web-local (MySQL+Redis), CI
MySQL, Den dev, eval (pull-only), OTel LGTM; `den-dev-up.sh`.

### 13.4 Helm (`packaging/helm/openwork-ee/`)

Chart `openwork-ee` 0.2.0: den-api :8788, den-web :3005, optional gateway :8791,
config/secret templating, ingress, pre-install/pre-upgrade migration job, audit
usage CronJob, retention job, `values.schema.json`, AWS/Azure/GCP examples, tests
(gateway, migration/upgrade, custom CA, node runtime, feature toggles,
observability, private MCP URLs).

### 13.5 Cloud Run / AUR

`packaging/cloud-run/` starter manifests (api, web, migrate). `packaging/aur/`
PKGBUILD/.SRCINFO for Arch (x86_64, aarch64).

### 13.6 Release pipeline

Stable releases are **tag-driven with zero commits**: `package.json` stays
`0.0.0-dev`; CI stamps the tag version. `pnpm release:cut` dispatches the
Release App workflow, which resolves the next version from the highest stable
`v*` tag, tags `origin/dev` HEAD, builds the matrix
(OpenWork/Cloud/Enterprise × macOS arm64+x64, Linux x64+arm64, Windows x64+arm64),
signs/notarizes, publishes assets/updater manifests, npm `openwork-server`, the
Daytona snapshot and AUR. Rollback re-points Latest, demotes to prerelease and
prepends a warning.

---

## 14. Testing, evals, worlds, scenarios

### 14.1 Unit and integration

| Area | Command |
|---|---|
| Root runtime baseline | `pnpm test:node-runtime` |
| App smoke | `pnpm test:health`, `test:boot`, `test:sessions`, `test:events`, `test:todos`, `test:permissions`, `test:session-switch`, `test:fs-engine`, `test:refactor`, `test:e2e` |
| App package tests | `apps/app/tests/*` (bun:test, happy-dom + RTL-style render) |
| Server | `pnpm --filter openwork-server test:readiness`, `test:fresh-install-engine`, `test:live-provider-sync`, `test:history-migration`; `bun test test/<file>.test.ts` |
| Desktop | `node --test test/*.test.mjs electron/*.test.mjs`, `pnpm --filter @openwork/desktop test:session-runner`, `check:electron`, `typecheck:electron` |
| Den API | `pnpm --filter @openwork-ee/den-api test` (229 files), `test:api`, `test:contract-tools` |
| Den DB | `den-db-check.yml` (generate must match committed migrations) |
| Den Web / Workbot UI / packages | per-package `node --test src/*.test.ts` / `bun test src` |

### 14.2 Evals (`evals/` — separate workspace)

```
evals/
├── core/         9 committed journeys, one *.e2e.test.ts each
├── proofs/       114 one-off PR proofs (*.proof.test.ts)
├── worlds/       134 world fixture modules + infra/
├── packages/     behaviors · cdp · design-review · env · hosts · labs · matchers
│                 open-workplace · test-artifacts · test-evidence · testkit · timeline
├── bin/          evals.mjs · world.mjs · test-files.mjs
├── runner/       prepare-stack.ts · stack-suite.ts (Vitest global setup)
├── drivers/      mock/driver processes (cloud connect, desktop policy, Office)
├── fixtures/     videos, Office OOXML, MCP app host HTML, kube fixtures
├── docs-shots/   deterministic documentation screenshot pipeline
├── bench/results/ historical benchmark JSON
└── scripts/      parity, typecheck, spec-lint, Freestyle checks, journey tools
```

Core journeys: `org-invite-join`, `core-chat`,
`thread-continues-after-restart`, `agent-connection-journey`,
`agent-permissions`, `app-smoke`, `packaged-update-install`,
`agent-signup-via-mcp`, `secure-keys-in-chat`.

Authoring model — `spec.world(...)` gives four capability-restricted channels:

| Channel | Role | Allowed effects |
|---|---|---|
| `seed` | arrange | create Den/desktops/browsers/data/mocks/sessions/faults; only writer |
| `user` | act as a person | trusted CDP input/navigation/reload, visible assertions, screenshots |
| `agent` | product automation rail | explicit `window.__openworkControl` actions |
| `probe` | observe | text/storage/hash/API reads, `eventually`; GET-only API |

Layer contract (imports only downward): matchers → cdp/labs → behaviors →
`@openwork/world` + env → testkit + `evals/bin`. Flags: `--local`, `--daytona`,
`--den <url>`, `--publish --pr <n>`, `--case`, `--engine`, `--strict-ref`.
Exit codes: `0` pass/published, `1` failed, `2` incomplete/skip.

Every non-docs PR runs `core/core-chat.e2e.test.ts` plus changed specs, and
publishes an evidence preview card.

### 14.3 Worlds (`worlds/`)

A world is a disposable, reproducible TypeScript script composing `server()`
(Den), `app()` (Electron), `appWeb()`, seeding helpers and `hold()`, owning
resources with `AsyncDisposableStack`.

Naming: `preview-*` (disposable, from a pushed commit or checkout),
`dev-*` (working tree, persistent state), `live-*` (production state; requires
`--allow-shared-state`), `workshop-*` (Daytona fleets).

Worlds: `preview-desktop`, `preview-den`, `preview-full`, `preview-app-web`,
`acme-web`, `preview-workbot`, `dev-app-web`, `live-desktop`, `live-app-web`,
`mcp-apps-demo`, `setup-sso-install-matrix`, `workshop-pair`, `workshop-fleet`,
`workshop-clone`, `workshop-pair-check`, `workshop-steps-check`,
`workshop-proof`, `workshop-fleetctl`.

CLI: `pnpm world up|down|list|forget|help|plan|outputs|attach`, flags
`--detach --timeout --stage --place local|daytona|freestyle --os
linux|macos|windows --source --seed --env --plain -- <script args>`.

Seeds: `fresh`, `team`, `restricted`, `workspace`, `plans`, `blank`.

`dev-app-web` is the manual headless verification path
(`pnpm world up dev-app-web --detach -- --browser` prints a CDP address);
`seed.appWeb({workspacePath})` is the spec path.

### 14.4 Scenarios (`scenarios/`)

`onboarding` (signup → workspace → invites → tools, with screenshots + Remotion
render), `desktop-startup-log`, `workshop-calendar-trust`, `workshop-live`.

---

## 15. Tooling and scripts

### 15.1 Root scripts (grouped)

```bash
# dev
pnpm dev                 # Vite + Electron, CDP 9823
pnpm dev:worktree        # isolated profile, mock keychain, random ports
pnpm dev:ui              # renderer only
pnpm dev:web             # Den web
pnpm dev:den             # local Den stack (node scripts/dev-local.mjs)
pnpm dev:den:api|:gateway|:web|:mysql|:db-push
pnpm dev:headless-web    # headless web world
pnpm dev:workbot         # Den + runner + Workbot
pnpm dev:sandbox         # .devcontainer dev sandbox

# build
pnpm build               # node scripts/build.mjs → @openwork/desktop build
pnpm build:ui | build:web
pnpm typecheck

# contracts
pnpm den:contract        # disposable MySQL → OpenAPI snapshot → SDK generate
pnpm sdk:build | sdk:check
pnpm api:snapshot | api:lint

# tests
pnpm test:health|boot|sessions|refactor|events|todos|permissions|session-switch|fs-engine
pnpm test:node-runtime
pnpm evals:e2e | evals:pr | evals:typecheck | evals:parity
pnpm world up <name>

# checks
pnpm check:outbound-access | check:ui-guardrails
pnpm features:sync | features:check
pnpm warden:check | warden:quick

# release
pnpm release:cut | release:review | release:rollback
pnpm hooks:install
pnpm docs:pdf
```

### 15.2 Build pipeline

`scripts/build.mjs` is a one-liner delegating to
`@openwork/desktop` → `scripts/electron-build.mjs`, which:

1. Stages OpenCode sidecars (`prepare-sidecar.mjs --force`), computer-use and
   dictation helpers.
2. Builds `@openwork/remote-sessions`, `@openwork/computer-use`, sandbox packages.
3. Stages runtime `node_modules` into `apps/desktop/.electron-runtime/node_modules`.
4. Writes Sentry build config; records the Auto opt-out marker; builds `free-auto`.
5. Builds `openwork-server` dist and OpenCode plugin deps, `headless-threads`.
6. Builds the renderer with `OPENWORK_ELECTRON_BUILD=1`.
7. Copies server dist/`package.json` into `apps/desktop/server`, relocates
   `constants.json` imports.
8. `node --check` every Electron `.mjs`, then `check-electron-bridge.mjs`.

### 15.3 Contract generation

`scripts/den-contract.mjs`: disposable local MySQL (refuses remote hosts) →
Drizzle push → OpenAPI snapshot → SDK generate, with a source/output digest cache
(`packages/sdk/src/gen/.contract-cache.json`). Only
`OPENWORK_CONTRACT_MYSQL_URL` may select alternate localhost credentials;
`DATABASE_URL` is never used. Generated artifacts (`packages/docs/openapi.json`,
`packages/sdk/src/gen/**`) are ignored build outputs — never committed or
hand-edited. An optional `pnpm hooks:install` pre-commit hook refuses
unstaged/untracked contract inputs.

### 15.4 Notable scripts

| Script | Purpose |
|---|---|
| `dev-local.mjs` | loads `.env.dev`, checks ports, auto-starts MySQL/Redis, migrates, then Turbo-runs Den API/Gateway/Web |
| `dev-headless-web.ts` | CLI over `worlds/dev-app-web.ts` (`--detach`) |
| `scripts/build.mjs` | root build entry |
| `scripts/docs-pdf.mjs` | Markdown+Mermaid → PDF via installed Chrome |
| `check-ui-guardrails.mjs` | TS-AST guard for DESIGN.md anti-patterns (ratchet baseline) |
| `check-outbound-access.mjs` | checks code against `docs/enterprise/outbound-access.json` |
| `features-sync.mjs` | regenerates Helm feature block/schema from `packages/features` |
| `i18n-audit.mjs` | missing/orphan/duplicate/unused translation keys |
| `mock-oauth-mcp-server.mjs` | OAuth/MCP mock for eval flows |
| `openwork-debug.sh` | dev-stack snapshot/tail/kill-orphans/diagnose/stop/start/reset |
| `scripts/release/*` | versions, verify-tag, stamp-version, cut, review, rollback, compose pins, electron asset publishing, Windows signatures |
| `scripts/workshop/*` | start/links/seat/stop for workshop fleets |
| `scripts/aur/*` | AUR render/publish/PR |

### 15.5 CI (54 workflows, highlights)

`ci-tests.yml` (unit + package desktop + smoke), `pr-proof.yml` (core journey +
changed specs + evidence), `api-contract.yml`, `ci-sdk.yml`, `ci-i18n.yml`,
`ci-enterprise-mcp-mock.yml`, `ci-opencode-openwork.yml`, `ci-openwork-ui-mcp.yml`,
`core-journeys.yml`, `freestyle-world-check.yml`, `freestyle-cleanup.yml`,
`den-db-check.yml`, `den-db-migrate.yml`, `publish-ee-images.yml`,
`publish-opencode-plugin.yml`, `release-macos-aarch64.yml`, `alpha-macos-aarch64.yml`,
`daytona-*`, `terraform-modules.yml`, `managed-deployments.yml`,
`ui-guardrails.yml`, `features-check.yml`, `codeql.yml`, `warden.yml`,
`warden-quick.yml`, `warden-clearance.yml`, `contributor-pr*.yml`,
`e2e-test-failure-alerts.yml`, `download-stats.yml`, `expedited-release-audit.yml`.

Local actions: `den-deps`, `setup-tests` (Node 24.22.1, pnpm 11.4.0, OpenCode from
`constants.json`, Bun 1.3.14), `setup-browser` (Xvfb + Chrome + OAuth probe),
`windows-signing`.

### 15.6 Devcontainer

`apps/desktop` in a full-stack sandbox viewed via noVNC: `node:24.22.1-bookworm`,
Electron/Chromium libs, Xvfb/x11vnc/noVNC, pnpm + Bun, MySQL 8.4, ports 3005 /
5173 / 6080 / 8788 / 9825. Daytona variants add snapshot scripts, recording and
screenshot helpers.

---

## 16. Engineering conventions and hard rules

From `AGENTS.md`, `DESIGN.md`, `CONTRIBUTING.md` and `README.md`:

1. **Confidentiality (hard rule, public repo)** — never let a branch name,
   commit, PR text, comment, fixture or evidence identify a customer, prospect,
   partner or outside person. Use internal ticket IDs; escalate leaks instead of
   rewriting history.
2. **Generated contracts** — Den route metadata and shared Zod schemas are the
   source of truth. OpenAPI and `packages/sdk/src/gen/**` are ignored artifacts.
   Never hand-edit them. Never regenerate a Drizzle migration snapshot to resolve
   an API conflict.
3. **Coding** — pnpm only (never npm/yarn); TypeScript with no `any`, casts or
   `as` unless unavoidable. Prefer Tailwind, React, shadcn/Base UI, TanStack
   Query, Zustand, Zod, Drizzle, Better-Auth. End users are non-technical.
4. **Feature flags** — every user-visible behaviour change ships behind a flag
   (`.opencode/skills/add-a-feature`). Ship unflagged only fixes that restore
   intended behaviour, polish, refactors, tests and `/admin` tooling.
5. **Verify headless** — check app UI in headless Chrome (`seed.appWeb` or
   `pnpm world up dev-app-web --detach -- --browser`), not by launching a window.
   Use the real desktop shell only for native capabilities (titlebar, menus,
   dialogs, `openwork://`, OAuth hand-off, browser pane, updater, packaged
   builds); prefer `--daytona` for those.
6. **App layer rules** — `src/app` and `src/i18n` never import `src/react-app` or
   `src/components`; leaf modules import nothing; `kernel/` and `infra/` sit
   below `domains/`; `shell/` may import everything; wire contracts live in
   `packages/types`.
7. **Routing** — URL is authoritative for workspace/session. Use
   `shell/workspace-routes.ts`; never hand-build `/session/...` or `/settings/...`
   for workspace-scoped flows; don't silently fall back to the first workspace.
8. **Control registrations** — `kind: "query"` reads must not focus the window;
   `kind: "command"` mutates and may use `expectedRevision`. Never register a
   backend read as a pretend navigation action.
9. **Sidebar rows** — compose with `SIDEBAR_ROW_LANE` /
   `sidebarRowPaddingInlineStart(depth)`; always render `SidebarGlyphSlot` first;
   add an assertion in `evals/specs/**/*.test.ts` when a row changes.
10. **Design** (DESIGN.md) — state, don't explain UI; title *or* description;
    progressive disclosure; blocked controls stay visible with reason; reuse
    `@/components`; density from data; one focal element; undo over confirm;
    consent names action/data/risk; evidence in PR; continuity over lifecycle;
    flat not boxed; compact rows; no auto-navigation/focus stealing; Base UI
    portals for floating surfaces; verb-first copy; sentence case; system type
    13 px/1.5; semantic colours; hairline borders; motion 120–200 ms ease-out.

---

## 17. Documentation index

### Engineering docs (`docs/`)

Root: release/emergency runbooks, API style, AWS EKS / Azure AKS / GCP GKE and
Cloud Run deployment, blank-slate profiles, CI build scopes, cloud agent gateway,
org role/access, CodeQL troubleshooting, Den API incident runbook, desktop app
policies + policy engine rollback, diagnostics, enterprise mock lab, enterprise
plan gating, extension manifest foundation, external MCP OAuth, feature
graduation, fork contributor CI, free Auto, gateway dashboard/deployment/
validation series, Google Docs tools, Google Workspace OAuth verification,
initial admin bootstrap, live provider sync, managed deployments, managed
response reliability/usage settlement, marketplace capabilities architecture,
MCP client OAuth, MCP UI control profile, Entra SSO+SCIM, model setting
continuity, native dictation, Node runtime security, OpenCode app parity, engine
migration, v1-v2 benchmarks, v2 parallel lane, org install links, remote chat
over MCP, secure secret fields, session offloading, single-org mode, testing
policy, Workbot account connect/adoption/Luna default/sharing.

Folders: `architecture/`, `browser/`, `computer-use/`, `deploy/gcp/`,
`development/`, `enterprise/`, `plans/`, `pr-proof/`, `quality/`, `security/`,
`support/`, `evidence/`, `images/`, `features/` (50+ one-line feature specs).

### Public docs (`packages/docs/`, Mintlify)

`start-here`, `desktop-app`, `ai-gateway`, `cloud`, `self-host`,
`model-context-protocol`, `slack`, `integrations`, `dashboards`, `roadmap.mdx`,
`changelog.mdx`, `docs.json`.

### Repository-level notes

`AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md`,
`CODE_OF_CONDUCT.md`, `LICENSE`, `LICENSES/`, `REUSE.toml`, `TRANSLATIONS.md`,
`changelog/`, `reports/`, `.warden/` (security/confidentiality/design review
skills), `.opencode/` (3 primary agents, 3 commands, 29 skills).

---

## 18. Glossary

| Term | Meaning |
|---|---|
| **OpenCode** | The agent engine OpenWork is built on; v1 (classic) and v2 (native sessions, faster) run as sidecars. `constants.json` pins v1 `v1.18.33`, v2 `2.2.0`. |
| **openwork-server** | Local HTTP API owning workspace/config/token state; proxies engines; the only thing the desktop renderer talks to for workspace data. |
| **Den** | The hosted/self-hosted control plane (orgs, teams, policies, inference, marketplaces, automations). |
| **Connect / capability** | An org-assigned tool surface (Google Workspace, Microsoft 365, external MCP) exposed through Den's MCP gateway. |
| **Capability** | A single searchable/executable operation surfaced by `search_capabilities` / `execute_capability`. |
| **Workbot** | One ongoing chat per member, run on the headless runner, with calendar/documents/computer. |
| **Headless runner** | Minimal agent runtime (model + MCP + scratch FS) used by automations, Slack, Workbot. |
| **World** | Disposable reproducible test environment launched by `pnpm world`. |
| **Seed** | Named data preset for a world (`fresh`, `team`, `workspace`, …). |
| **Journey / proof** | Committed long-lived eval (`core/`) vs one-off PR eval (`proofs/`). |
| **Engine migration** | Host-owned OpenCode v1→v2 history migration with backups. |
| **Free Auto** | Signed-out desktop inference with proof-of-work + signed desktop proof. |
| **Den TypeID** | Prefixed, sortable IDs (`organization`, `member`, `request`, …) used across Den tables. |
| **Workspace run mode** | Local vs cloud execution mode per workspace. |
| **Agent viewport** | Emulated browser viewport (`panel`, `desktop`, `tablet`, `phone`) so background tabs never steal the screen. |

---

## 19. Where to start reading

| Goal | Start here |
|---|---|
| Understand the UI | `apps/app/src/react-app/ARCHITECTURE.md`, then `shell/app-root.tsx`, `domains/session/chat/session-page.tsx`, `domains/session/sync/session-sync.ts` |
| Understand the chat stream | `src/app/lib/opencode*.ts` → `domains/session/sync/session-transcript-deltas.ts` → `surface/session-surface.tsx` → `components/chat/message-list.tsx` |
| Understand Electron | `apps/desktop/electron/main.mjs`, `preload.mjs`, `runtime.mjs`, `browser-panel.mjs`, `computer-control*` |
| Understand the local API | `apps/server/src/server.ts`, `src/routes/*`, `src/engine*.ts`, `src/opencode-plugins/*` |
| Understand Den | `ee/apps/den-api/src/app.ts`, `src/http/routes/*` (via `registerXxxRoutes`), `src/mcp/*`, `ee/packages/den-db/src/schema/*` |
| Understand inference | `ee/apps/gateway/src/proxy.ts`, `src/gateway.ts`, `src/auto-router/*`, `packages/free-auto` |
| Understand headless | `ee/apps/headless-runner/src/runner.ts`, `model.ts`, `mcp.ts`, `store.ts`; `ee/packages/headless-protocol` |
| Write a test | `.opencode/skills/write-a-spec`, `evals/core/`, `evals/packages/testkit` |
| Add a feature | `.opencode/skills/add-a-feature`, `packages/features/src/registry.ts` |
| Ship a release | `docs/RELEASING.md`, `.opencode/skills/release` |

---

## 20. Notable gaps and risks

1. **Den API is enormous** (~163k LOC, 496 routes, 190 tables, 229 test files).
   Deny-by-default route access depends on `check-audit-route-coverage.ts` and
   `test/api/*` staying green.
2. **Two credential planes** — `llm_provider` (secret delivered to the device)
   vs `gateway_providers` (secret held server-side). `inference-providers` is an
   alias layer over the gateway tables.
3. **One encryption key** (`DEN_DB_ENCRYPTION_KEY`) is shared by DB columns,
   gateway provider credentials, Office sessions and provider-test signatures.
4. **MCP is policy-heavy** — four transports plus a compat proxy; tool visibility
   depends on org features read per request.
5. **OpenAPI drives the MCP catalog**, so drift between `describeRoute` metadata
   and handler behaviour changes agent tool availability and search ranking.
6. **No tray, no global shortcuts, no `desktopCapturer`** in the desktop shell.
   Screen capture belongs to the computer-use helper.
7. **Main renderer runs with `sandbox: false`** (preload needs Node); isolation
   relies on context isolation, a narrow bridge, sender checks and command
   allowlisting.
8. **Distribution flavours share one bundle identifier** and therefore one
   userData/Squirrel domain; only naming, activation, updater channel and protocol
   display name differ.
9. **Two workspace stores** — desktop (`openwork-workspaces.json`) and server
   (`server.json`) — reconciled by `runtime.mjs`.
10. **Free Auto is off by default** unless the desktop host supplies eligibility
    and the managed engine owns the local server.
11. **Public repo** — any real customer name in code, fixtures, branches or PRs
    is a security incident, not a nit.
