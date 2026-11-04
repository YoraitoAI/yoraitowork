# YoraitoWork Handoff

Date: 2026-11-04
Branch: `yoraito/slice-1-brand`
Private repository: `https://github.com/kingkong9128/yoraitowork`
Windows release: `https://github.com/kingkong9128/yoraitowork/releases/tag/yoraito-windows-2026-11-04`

## What this is

YoraitoWork is a finance agent workspace built on the OpenWork MIT desktop core.
OpenWork remains the shell and runtime. The product layer adds finance flows,
generic data ingestion, local snapshots, Parquet/DuckDB calculations, approvals,
evidence, connectors, and local-model authoring.

This is not a new general ledger, not an ERP, and not a dashboard suite.

## Where things live

- Product code: repository root
- Product docs: `docs/yoraito/`
- Packaged Windows build: `apps/desktop/dist-electron/windows/`
- Local model guards: `apps/app/scripts/mlx-server-guarded.mjs`
- MLX/document test: `apps/app/scripts/mlx-doc-flow-e2e.ts`

This repository is the product code plus `docs/yoraito/`. The parent workspace
still has the original local docs tree; this repo is the shared handoff copy.

## Working now

### Data lake

The calculation path is:

```text
source file / browser download / connector records
  -> data.ingest or data.records
  -> immutable snapshot
  -> Parquet
  -> data.contract
  -> query.duckdb
  -> workbook / report
  -> evidence
```

Implemented generic operations:

- `data.snapshot`
- `data.inspect`
- `data.snapshots`
- `data.ingest`
- `data.records`
- `data.parquet`
- `data.contract`
- `query.duckdb`

`query.duckdb` records:

- snapshot manifest hash
- Parquet file hashes and row counts
- query hash
- result columns and rows
- exact source row numbers for simple single-table projections
- table-level row coverage for joins, aggregates, unions, and CTEs
- column lineage for result columns

Flow run manifests include `dataEvidence`. Evidence ZIP/PDF packs include
`lineage.json`. `report.pack` can include lineage. The offline verifier checks
the ledger chain and the reconstructed run-manifest hash.

There are no external PostgreSQL/MySQL/SQLite query operations. Those were
removed because they were the wrong model. DuckDB is local and operates on
snapshots.

### Flows and trust

- Frozen flows by hash
- DAG execution
- persistent approvals and run state
- propose -> approve -> commit -> receipt -> verify for writes
- HMAC-signed local actor approvals
- hash-chained run ledger
- browser recordings -> flow drafts
- browser downloads captured and accepted directly by `data.ingest`
- connector arrays accepted by `data.records`

### Local models

Ollama and any OpenAI-compatible local endpoint work through the existing
provider path. MLX is Apple Silicon only and is not part of the Windows story.

MLX authoring was verified with Qwen3.5-4B on macOS. The guarded server:

- refuses to start below 6 GB available memory
- kills above 10 GB RSS
- bounds prompt cache to 512 MB
- uses 4-bit KV cache
- sets decode/prompt concurrency to 1
- kills if free memory falls below 1.5 GB

The client also refuses prompts over 24,000 characters and caps completion at
4,096 tokens.

Run it with:

```bash
cd apps/app
MLX_MODEL=mlx-community/Qwen3.5-4B-MLX-4bit \
MLX_PORT=18111 \
MLX_MIN_FREE_MB=6000 \
MLX_MAX_RSS_MB=10240 \
pnpm mlx:server
```

Document-flow verification:

```bash
MLX_BASE_URL=http://127.0.0.1:18111/v1 \
MLX_MODEL=mlx-community/Qwen3.5-4B-MLX-4bit \
pnpm --filter @openwork/app test:mlx-docs
```

### Windows

A Windows x64 portable ZIP was cross-built on macOS:

```text
apps/desktop/dist-electron/windows/yoraitowork-win-x64-0.0.0-dev.zip
```

SHA-256:

```text
d3e8c39a031e703b6bf9a855ce499bdd681a968bb0d7640788d9832ec83f5389
```

It contains:

- Windows x64 Electron app
- Windows sidecars
- DuckDB Windows x64 binding
- Windows terminal/PTY binding
- PDFium

It was inspected but not executed on Windows.

Known limitation of the cross-build: computer-use and dictation Windows helpers
are missing. The Windows CI workflow builds them on a real Windows runner.

Build script:

```bash
pnpm --filter @openwork/desktop package:yoraito:windows
```

On macOS, a preview ZIP can be produced with:

```bash
YORAITO_ALLOW_CROSS_WINDOWS=1 pnpm --filter @openwork/desktop package:yoraito:windows
```

Windows CI:

```text
.github/workflows/yoraito-windows.yml
```

Use Ollama on Windows:

```text
http://127.0.0.1:11434
qwen2.5:3b
```

## Verification

Last run before the Windows packaging work:

```text
131 finance tests pass
1 skipped
0 failed
```

App/MCP builds pass. Packaged macOS Playwright suite passes five tests.

Windows verification:

- Windows CI build completed successfully.
- NSIS installer is a PE32 Windows self-extracting installer.
- Installer SHA-256 matches the release asset.
- The installer has not been manually run on a Windows desktop yet.

Cross-build content checks:

- `YoraitoWork.exe` is PE32+ x86-64
- `opencode.exe` is PE32+ x86-64
- DuckDB Windows binding is present
- Windows `node-pty` prebuild is present

## Known gaps

1. No real-client pilot yet. This is the main product risk.
2. Windows portable build has not been run on Windows.
3. Cross-built Windows ZIP lacks computer-use/dictation helpers; the NSIS installer includes them.
4. Windows installer is unsigned until signing credentials are configured.
5. macOS release is ad-hoc signed; Developer ID/notarization is blocked.
6. Schema drift stops the flow. Recovery is a new snapshot plus a new flow
   version, not resuming the same run.
7. `data.records` is generic but adds surface. It can be folded into
   `data.ingest` if the tool count should shrink.
8. No retention policy for snapshots yet.

## Do not do

- Do not add connector-specific tools or flows.
- Do not add client-specific tools.
- Do not import or depend on `ee/`.
- Do not calculate against live customer systems.
- Do not mutate a snapshot in place.
- Do not push to the upstream OpenWork remote.
- Do not commit credentials, client data, or `.env` files.

## Next

1. Run the Windows NSIS installer on a real Windows machine with Ollama.
2. Fix only what blocks that run.
3. Then run one real read-only client flow and produce an evidence pack.
4. Sign/notarize before external distribution.

## Archived docs

Historical and potentially confusing documents are in `archive/`. They are not
authoritative. Current authority is:

- `AGENTS.md`
- `DATA-LAKE-REMEDIATION.md`
- `REMEDIATION-PLAN.md`
- `FLOW-ENGINE-PLAN.md`
- `CAPTURE-TO-FLOW-PLAN.md`
- `ARCHITECTURE.md`
- `PACKAGING-YORAITOWORK.md`
- `LOCAL-MODEL-INSTALL.md`
