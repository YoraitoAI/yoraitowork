# YoraitoWork Handoff

Date: 2026-11-04
Branch: `yoraito/slice-1-brand`
Private repository: `https://github.com/YoraitoAI/yoraitowork`
Windows release: `https://github.com/YoraitoAI/yoraitowork/releases/tag/yoraito-windows-2026-11-05`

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

A Windows x64 NSIS installer was built on GitHub Actions after PR #6:

```text
https://github.com/YoraitoAI/yoraitowork/releases/tag/yoraito-windows-2026-11-05
```

SHA-256:

```text
c2fe10e26cba00f085cb8c7ea28d018e22373f7fe479247a495a83622e3a55dd
```

A newer build from `main` after PR #7 adds the opt-in small-model profile:

```text
https://github.com/YoraitoAI/yoraitowork/releases/tag/yoraito-windows-2026-11-05-pr7
```

SHA-256:

```text
7215b7a9aa6b9219f887a834981862bc9890d7e52a2488ba9b492c5043dc43af
```

CI run: `42071220100` (commit `b2a27e2`).

Latest build with PR #10–#14 (Word SOP, bank statements, local-only isolation, audit signing):

```text
https://github.com/YoraitoAI/yoraitowork/releases/tag/yoraito-windows-2026-11-06-pr10-14
```

SHA-256:

```text
faac27befc46f0c3d18ea67e8c43865b656af61bca380e3ae7c17ed71c38a00b
```

CI run: `42255121167` (commit `90a3072`).

The installers include:

- Windows x64 Electron app
- Windows sidecars
- DuckDB Windows x64 binding
- Windows terminal/PTY binding
- Windows computer-use and dictation helpers
- PDFium

A macOS-cross-built portable ZIP also exists for inspection:

```text
apps/desktop/dist-electron/windows/yoraitowork-win-x64-0.0.0-dev.zip
```

The cross ZIP lacks the Windows helpers. Use the NSIS installer for testers.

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
