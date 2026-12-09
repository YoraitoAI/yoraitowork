# YoraitoWork public alpha limits

**Status:** public alpha, version 0.1.0-alpha.1, 2026-12. The team has tested the workspace and several finance flows; this is not a complete validation of every workflow.

## What is tested

- First-run workspace on macOS and Windows.
- Chat, sessions, files and terminal.
- Local models (Ollama; MLX on Apple silicon) and bring-your-own providers.
- The finance flows and approvals exercised by the team.
- Evidence export and the offline verifier.
- Model Diff and Sync over MCP when their standalone MCP commands are installed.

## What is not yet guaranteed

- Every connector against every accounting system. Sync and the other tools have their own alpha limits.
- Every industry or entity structure. This is not only a month-end close product; the same workspace is used for analysis, cleanup, reporting, reconciliation and review.
- Every model provider and every model. Behaviour differs by model and provider.
- A clean upgrade from the earlier `0.0.0-dev` builds. Back up your workspace before switching.
- Multi-user or team sync. The first alpha is one person on one computer.
- A signed or notarized build. The first public alpha is unsigned; on macOS, right-click the app and choose Open the first time, and expect a SmartScreen warning on Windows.
- An automatic updater. The alpha requires a manual download for the next release.
- An independent security review.

## Pack integration

- Model Diff and Sync have standalone MCP commands. Work can add them in **Settings → MCP** when those commands are installed.
- The `0.1.0-alpha.2` Windows desktop installers for Reporting, Tax, Recon, Cap Table and Expenses ship a standalone MCP server at `resources/mcp/<name>.exe`; add the installed path in **Settings → MCP**. The app window still runs the web app.
- Evidence has a standalone MCP command (`yoraito-evidence-mcp --root FOLDER`). It is not in the shared suite because each workspace has its own root.
- The Claude Desktop suite is separate. Installing the suite does not add its tools to YoraitoWork.

## Data and privacy

- Workspace files stay in the folder you choose.
- Tool data stays in `~/.yoraito/<tool>` and is read through MCP.
- If you configure a cloud model, the prompt and the content you send go to that provider. Local-first means the workspace and files are local; it does not mean a cloud model is local.
- The app does not silently fall back to a Yoraito cloud service. There is no Yoraito account.
- YoraitoWork sends no product analytics to PostHog, Sentry or OpenWork. The OpenWork PostHog key is compiled out of this build.

## Human controls

- The agent can read, explain and propose.
- Approvals, payments, postings, filing and sign-off stay in the tool's UI.
- The agent cannot approve its own work.

## Known rough edges

- The installer is large.
- The first CI-built Windows installer may not include the Tally connector unless the build stages it with `YORAITO_TALLY_CONNECTOR_DIR`.
- The Computer Use helper app is still named "OpenWork Computer Use" in macOS System Settings. It belongs to YoraitoWork and is safe to allow; the name will change in a later release.
- Some browser and computer-use actions depend on OS permissions.
- The OpenWork upstream is updated periodically; a release can lag the latest upstream.
- Evidence packs prove integrity and reproducibility, not the truth of the underlying records or an audit opinion.

## Reporting a problem

Open a normal issue for a product bug. For a security issue, follow [SECURITY.md](../SECURITY.md) and do not include client data.
