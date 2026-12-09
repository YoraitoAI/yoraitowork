# YoraitoWork 0.1.0-alpha.1

First public alpha of the free finance agent workspace.

## What is in it

- A local workspace for files, workbooks, research and finance flows.
- Chat, sessions, terminal, browser and computer use.
- Local models and bring-your-own model providers.
- Finance flows, approvals and evidence.
- No product analytics: the OpenWork PostHog key is compiled out and the Settings toggle is hidden.
- MCP client with a pack registry for Model Diff, Sync, Reporting, Tax, Recon, Cap Table, Expenses and Evidence.

## Platforms

- macOS Apple silicon
- Windows x64

## Pack availability

- Model Diff and Sync can be added over MCP when their standalone MCP commands are installed.
- Reporting, Tax, Recon, Cap Table and Expenses ship a standalone MCP server in their `0.1.0-alpha.2` Windows desktop installers at `resources/mcp/<name>.exe`.
- Evidence has a standalone MCP command (`yoraito-evidence-mcp --root FOLDER`) plus the CLI and verifier in this alpha.

## Known limits

See [ALPHA-LIMITS.md](ALPHA-LIMITS.md). The build is unsigned; the updater is not automatic; the finance tools keep their own alpha limits.

## Install

Download the macOS or Windows artifact from the release page and check the SHA-256 beside it.

## Checksums

The release page carries a SHA-256 file for each artifact. Verify it before installing.
