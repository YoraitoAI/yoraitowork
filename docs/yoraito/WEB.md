# YoraitoWork in a browser

`pnpm yoraito:web` runs YoraitoWork as a web app: the OpenWork server serves the app and its API from one process
(`openwork-server web`), and you open it in a browser. Chat, the agent's finance tools and the Flows page work as in
the desktop app.

## Run it

```sh
pnpm install
pnpm --filter @openwork/app build:yoraito-web    # the browser build, once (and after app changes)
pnpm --filter @openwork/app build:finance-mcp    # optional: the built finance server; without it Bun runs the source
pnpm yoraito:web --open                           # http://localhost:8787
```

Other flags go to `openwork-server web`: `--port`, `--host`, `--workspace <folder>` (default: the current
folder), `--open`, `--no-bootstrap-token`.

Data lives in `~/.yoraitowork-web` (set `YORAITO_WEB_HOME` to move it), apart from OpenWork and from the desktop app.
Flows, runs, approvals and connector settings are in `finance/` there, one folder per client, as in the desktop's
own data folder.

## How it works

The desktop app runs the Flows workbench (flows, runs, approvals, journals, clients, connectors, schedules, folder
watches) in its main process and the page reaches it over IPC. A browser has no main process, so:

- `packages/finance-workbench` holds those operations without Electron. Each call starts the finance server and runs
  one tool, with the active client's folders, the connector values and the local actor, exactly as the desktop does.
- The server offers them at `POST /finance/command/<name>` (`apps/server/src/routes/finance.ts`), plus
  `/finance/upload`, `/finance/folders`, `/finance/oauth/<id>`, `/finance/oauth-callback` and `/finance/status`. They are on only under `openwork-server web` for
  the YoraitoWork build (`YORAITO_WEB_WORKBENCH=1`, set by the server). The desktop also runs this server, and there
  the routes stay off, so schedules never fire twice.
- In the app, a `desktopBridge.finance*` call goes over HTTP when there is no Electron
  (`apps/app/src/app/lib/finance-web-bridge.ts`), so the pages are unchanged.
- The server runs schedules and folder watches for the active client while it is up.

### Every other desktop call

`desktopBridge` has about 130 commands (`packages/types/src/desktop-ipc.ts`); 45 are `finance*`. Without Electron,
each call goes through one place, `apps/app/src/app/lib/desktop-web-bridge.ts`, which answers it in this order:

1. **In the browser**, when a browser can do it: notifications (the browser's own, after it asks for permission),
   joining a path, and "open" or "show in folder" for a file, which download it instead.
2. **The Flows workbench** routes above, for `finance*`.
3. **The server**: `POST /desktop/command/<name>` with `{ "args": [...] }` (`apps/server/src/routes/desktop-web.ts`).
   The server keeps a table of the commands it can answer and the token scope each needs. A command not in the
   table is answered `501 { "code": "not_available" }`, and the app throws `DesktopUnavailableError`.

| Command | Scope | What the server does |
|---|---|---|
| `appBuildInfo` | viewer | the server's version and build |
| `readOpencodeConfig` | viewer | `GET /workspace/<id>/opencode-config` |
| `writeOpencodeConfig` | collaborator | `POST /workspace/<id>/opencode-config` |
| `listLocalSkills`, `readLocalSkill` | viewer | `GET /workspace/<id>/skills[/<name>]`, only skills inside that folder |
| `writeLocalSkill`, `installSkillTemplate`, `uninstallSkill` | collaborator | `POST` / `DELETE /workspace/<id>/skills` |
| `finance*` | as in `routes/finance.ts` | `POST /finance/command/<name>` |

The desktop passes a folder (`projectDir`); the server turns it into the workspace with that path and sends the call
to its own workspace route, as the same caller. Approvals, audit records, reload events and the managed policy check
apply as they do for any other call to that route. A folder that is not one of the server's workspaces is refused.

`GET /desktop/file?path=<absolute path>` (viewer) is the download behind "open" and "show in folder". It serves only
files inside the server's workspaces and authorized folders, after following links, up to 512 MB.

Pages hide what needs the desktop app through platform capabilities (`platform-capabilities.ts`): the terminal,
computer use, the updater, desktop integration, the native file and folder pickers, and "Open with". A
`not_available` error means a page asked for one of those anyway.

## Who can do what

The server's own account is the local actor, with the roles set on the Flows page, as on the desktop. Approval rules
are the desktop's: a reviewer approves, and the proposer of an action cannot approve it.

Each route also needs a token scope:

| Scope | Commands |
|---|---|
| viewer | lists, runs, approvals, journals, clients, connector status (never secrets), run outputs |
| collaborator | run, save and freeze flows, approve, journals, clients, schedules, folder watches, uploads |
| owner | save or delete connector credentials, connect a provider, change the actor's roles |

There is one actor per server. Separate sign-in per person is not part of this.

## Differences from the desktop app

- **Files:** a file you pick is uploaded to the server (up to 50 MB) into the active client's `uploads/` folder, and
  the flow uses that copy.
- **Folders** (an input of kind folder, or a folder to watch) are picked from the server's own folders, since a
  browser cannot hand a folder to the server. The picker starts at the finance folder, the workspaces, authorized
  folders and `YORAITO_WEB_ARTIFACT_ROOTS`, and lists nothing outside them. A path can still be typed.
- **Run outputs** are read only from inside the finance folder, the workspaces, authorized folders and any folder in
  `YORAITO_WEB_ARTIFACT_ROOTS`. "Show in folder" downloads the file instead.
- **Connecting a provider by sign-in** (QuickBooks, Gusto, Google, Microsoft):
  - With `YORAITO_WEB_PUBLIC_URL` set to the address people use (https, for example `https://yoraito.firm.example`),
    the provider returns to `<that address>/finance/oauth-callback`, so the browser can be on any computer. Register
    that address as a redirect URI in the provider's app. `/finance/status` shows the exact address.
  - Without it, the provider returns to a listener on the server's own loopback address, which works only when the
    browser runs on the server's computer. Otherwise enter the credentials in the connector form.
- **Recording a browser demonstration** needs the desktop app.
- **Environment variables** for the server (Settings → Environment on the desktop) are set where the server is
  started; that page needs the server's host token, which a browser is never given, so the web version does not show
  it. Model provider keys are added under AI Providers as usual.
- **Provider keys are the server's own.** OpenCode keeps them in `~/.yoraitowork-web/xdg/data/opencode/auth.json`,
  not in the server account's `~/.local/share/opencode`. (Before this, the web version read and wrote that shared
  file; keys added through it then need adding again.)
- **No OpenWork hosted model.** Both YoraitoWork builds set `OPENWORK_DISABLE_FREE_INFERENCE` and
  `OPENWORK_DISABLE_HOSTED_MODELS` (and the web build `VITE_DISABLE_OPENWORK_MODELS`), so prompts and the client
  files in them go only to the providers the firm sets up, never to OpenWork's free model.
- **Stored credentials** are encrypted with AES-256-GCM. The key is `YORAITO_WEB_SECRET_KEY` (32 bytes, base64)
  when set, else a random key in `finance/web-secret.key`, readable only by the server's account. The desktop uses
  the operating system's secure storage instead. Their files have different names (`connectors.web.enc`), so neither
  touches the other's.

## Not in the web version yet

These need more than a server route, so each is its own piece of work:

- **Terminal.** A shell in the browser is a PTY on the server streamed over a WebSocket. It runs commands as the
  server's account, so it needs its own owner-only design and review before it is offered over a network.
- **Computer use and recording browser demonstrations.** They drive a real screen or browser. In a web version that
  is a headless browser on the server, streamed to the page.
- **Creating a workspace from a local folder.** The browser cannot hand the server a folder; workspaces are the
  server's (`--workspace`).
- **Dictation.** The browser's speech recognition sends audio to the browser maker's servers, which a firm's client
  calls should not do without a decision.
- **One person, one sign-in.** There is one actor per server and tokens are shared; per-person accounts and each
  person's own workbench state are a separate milestone.

## Running it for other people

`openwork-server web` signs in any browser that reaches it, which is fine on `localhost`. On a network, pass
`--no-bootstrap-token` (people then sign in with the client token the server prints), put an HTTPS proxy in front
(for example `tailscale serve`) and pass its name with `--allowed-hosts`. Set `YORAITO_WEB_PUBLIC_URL` to that
https address so provider sign-in works from people's own computers. Set `YORAITO_WEB_SECRET_KEY` from a secrets
manager rather than keeping the key file next to the data.
