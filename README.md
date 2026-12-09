# YoraitoWork

**YoraitoWork is the free finance agent workspace.** It runs on your computer, works on your files, and keeps the work — the files, the calculations, the approvals and the evidence — in one place.

**Status: public alpha, version 0.1.0-alpha.1.** The workspace and several finance flows have been tested; not every flow has. Check every output before relying on it. See [alpha limits](docs/yoraito/ALPHA-LIMITS.md) and the [release plan](docs/yoraito/RELEASE-PLAN.md).

## What it is for

YoraitoWork is not only a month-end close tool. It is a workspace for the everyday work around finance:

- open a workbook, trace a figure and explain what moved;
- compare two versions of a model or a report;
- read a folder of statements, invoices or exports and turn it into a working table;
- run a repeatable flow with approvals and an evidence trail;
- use a browser or the local filesystem while the agent works;
- use a local model or bring your own model provider.

The finance layer adds flows, approvals, evidence, a local data lake and connectors. The shell is built from the MIT OpenWork core; the `ee/` tree, OpenWork Cloud login and OpenWork update feed are removed.

## What stays local

- Your workspace files stay in the folder you choose.
- Tool data stays in `~/.yoraito/<tool>` and is read through each tool's MCP server.
- Models can be local (Ollama, MLX, any OpenAI-compatible endpoint) or a provider you configure. If you choose a cloud model, the prompt and the content you approve go to that provider under your account.
- There is no Yoraito account, no product analytics and no silent cloud fallback. The OpenWork PostHog key is compiled out of the YoraitoWork build.

## Tools in the workspace

YoraitoWork is an MCP client. Each Yoraito tool keeps its own data; where a release exposes an MCP server, the workspace attaches it without copying the tool's database or UI.

Today:

- **Model Diff** and **Sync** have standalone MCP commands and can be added in **Settings → MCP** when those commands are installed.
- **Reporting, Tax, Recon, Cap Table and Expenses** ship a standalone MCP server in their `0.1.0-alpha.2` Windows desktop installers at `resources/mcp/<name>.exe`. Add the installed path in **Settings → MCP**. The Claude suite already serves the same tools to Claude Desktop.
- **Evidence** has a standalone MCP command, `yoraito-evidence-mcp --root FOLDER`, plus the CLI and offline verifier.

The machine-readable list is [`yoraito-packs.json`](yoraito-packs.json). The behaviour that goes with it is in [the MCP guide](docs/yoraito/MCP-TOOLS.md).

The human steps stay in the tool: approvals, payments, postings and sign-off are not taken by the agent.

## Install

The alpha is published from the [GitHub release page](https://github.com/YoraitoAI/yoraitowork/releases) once the tag is built. The site page at `yoraito.ai/work` will become the primary download when it is live.

The alpha builds are not code-signed yet. On macOS, right-click the app and choose **Open** the first time; Windows SmartScreen will show a one-time warning. Check the SHA-256 beside each download.

## Models

YoraitoWork works with any model the OpenCode engine supports: Anthropic, OpenAI, Google, OpenRouter, a local Ollama or MLX model, or any OpenAI-compatible endpoint. You bring the key or run the model locally.

## Safety

- Permissions are asked before tools that can change files or reach the network.
- The finance layer records flows and approvals; evidence packs can be checked offline.
- The agent cannot approve, pay or post. Those are human controls in the tools.
- YoraitoWork is not an audit opinion, a tax preparer or a filing service.

## Development

Requires Node 24.22.1 and pnpm 11.4.

```bash
pnpm install
pnpm --filter @openwork/types build
pnpm --filter openwork-server build
pnpm --filter @openwork/app build:finance-mcp
pnpm --filter @openwork/desktop package:yoraito:dir
```

Build and packaging notes are in [docs/yoraito/PACKAGING-YORAITOWORK.md](docs/yoraito/PACKAGING-YORAITOWORK.md). Upstream sync and the MIT obligations are in [docs/yoraito/UPSTREAM.md](docs/yoraito/UPSTREAM.md).

## License and upstream

The OpenWork core is MIT. The fork's removals and changes are listed in [SUBTRACTIONS.md](docs/yoraito/SUBTRACTIONS.md). See [LICENSE](LICENSE), [NOTICE](NOTICE) and [LICENSES](LICENSES) for the exact terms and third-party notices.

## Support

- Security: [SECURITY.md](SECURITY.md). Do not open a public issue for a vulnerability.
- Bugs and questions: use the repository issues once the public alpha is open.
