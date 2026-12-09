# MCP tools in YoraitoWork

YoraitoWork is an MCP client. It does not copy another tool's UI or read its database. Each Yoraito tool keeps its own data; where a release exposes an MCP server, the workspace attaches it and uses the tools.

`yoraito-packs.json` at the repository root is the machine-readable list. This page is the behaviour that goes with it.

## The boundary

- The pack owns its data under `~/.yoraito/<pack>` (Recon still uses its older `~/.yoraito-recon` folder).
- Work calls the pack over MCP. It never opens the pack's DuckDB, event log or receipts directly.
- Work can read, explain and propose.
- Approvals, payments, postings, filing and sign-off stay in the pack's own window.
- Sync is the read model. Work's finance sidecar handles its own write/approval/evidence path; do not duplicate Sync's read connectors inside Work.
- The Claude Desktop `.mcpb` suite is for Claude Desktop. Work has its own MCP settings and does not install a `.mcpb` inside itself.

## Pack commands and current availability

| Pack | Command | MCP today? | Needs | Human step |
|---|---|---|---|---|
| Model Diff | `yoraito-model-diff-mcp` | Yes, when the command is installed | the Python package or the Claude suite; the desktop app does not put it on PATH | review the diff |
| Sync | `yoraito-sync mcp` | Yes, when Sync is installed | Sync daemon and install key; on Windows the app path is `%LOCALAPPDATA%/Programs/Yoraito Sync/yoraito-sync.exe` | connect a company; keep Sync running |
| Reporting | `yoraito-reporting-mcp` | Yes, from the alpha.2 Windows installer | installed at `resources/mcp/yoraito-reporting-mcp.exe` | review statements/MIS and sign-off |
| Tax | `yoraito-tax-mcp` | Yes, from the alpha.2 Windows installer | installed at `resources/mcp/yoraito-tax-mcp.exe` | review documents; file manually |
| Recon | `yoraito-recon-mcp` | Yes, from the alpha.2 Windows installer | installed at `resources/mcp/yoraito-recon-mcp.exe` | resolve exceptions in Recon |
| Cap Table | `yoraito-captable-mcp` | Yes, from the alpha.2 Windows installer | installed at `resources/mcp/yoraito-captable-mcp.exe` | issue/approve grants in Cap Table |
| Expenses | `yoraito-expenses-mcp` | Yes, from the alpha.2 Windows installer | installed at `resources/mcp/yoraito-expenses-mcp.exe`; start Expenses first | approve, schedule and pay in Expenses |
| Evidence | `yoraito-evidence-mcp --root FOLDER` | Yes, standalone | the Evidence package and a workspace folder | sign and verify offline |

The alpha.2 Windows desktop installers ship a one-file console server beside the app at `resources/mcp/<name>.exe`. The app window still runs the web app; the console binary is the MCP transport. `discover.win` in `yoraito-packs.json` records the installed path. Add that path if the command is not on PATH.

## Start and health

For a daemon-backed pack, a future Tools page should:

1. Check the health URL.
2. If it is not running, show **Start** and run the `start` command.
3. Wait for health before adding the MCP server.
4. Show the pack version and the data folder.
5. Never start a second copy if one is already listening.

`Sync` uses `http://127.0.0.1:8765/api/health`; `Expenses` uses `http://127.0.0.1:8787/api/health`.

In this alpha, start the daemon yourself before using its MCP server.

## Adding a pack

1. Install the tool from Yoraito Desktop or its release page.
2. Make sure the tool's MCP command or installed path is available (`discover.win` in the registry).
3. Open Work's **Settings → MCP** and add the command, or the installed path, from `yoraito-packs.json`.
4. Start the daemon if the pack needs one.
5. Read the pack's skill resource before the first tool call.
6. Confirm that the pack's own window has the approval controls.

## Versioning

- Work `0.x`, packs `0.x`/`1.x`, Desktop `2.x` and the Claude suite `0.x` are versioned separately.
- A pack declares the minimum Work/Desktop version it supports.
- The registry is the source of truth. Do not hardcode pack versions in the UI.

## Safety

- Tools marked as writes in the pack must be confirmed with the person first.
- The agent cannot approve, pay or post.
- A cloud model receives the prompt and the content the person sends; local-first describes the workspace and files, not a cloud model.
- A pack that fails to load is shown as skipped with the reason, not silently dropped.

## Evidence

Evidence has a standalone MCP server, `yoraito-evidence-mcp --root FOLDER`, plus the CLI and offline verifier. It is not in the shared Claude suite because each evidence workspace has its own root. Add the command with the folder as its argument.
