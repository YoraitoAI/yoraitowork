# Data Lake Remediation Plan

## Implementation status

- Phase 0: **done** — external database query layer removed.
- Phase 1: **done** — `data.snapshot`, `data.inspect`, and `data.snapshots`; workbench snapshot browser.
- Phase 2: **done for CSV/XLSX/JSON/Parquet/records** — `data.parquet`, `data.ingest`, `data.records`.
- Phase 3: **MVP done** — `query.duckdb` with snapshot/Parquet/query hashes, returned row data, and integrated lineage.
- Phase 4: **MVP done** — the reference client has a snapshot → Parquet → `query.duckdb` flow and runs September and October.
- Phase 5: **done** — run manifests include `dataEvidence`; evidence ZIP/PDF packs include `lineage.json`; `report.pack` accepts and exports lineage; the offline verifier checks the run manifest hash and counts lineage entries.
- Phase 6: **source acquisition is generic** — `browser.run`/`browser.actions` capture downloads and `data.ingest` accepts them; any connector or API array enters through `data.records`. There are no connector-specific operations, flows, or snapshot actions.
- Phase 7: reference client extended; real-client pilot still pending.
- Packaged verification: **pass** — the packaged sidecar queried a real temporary DuckDB snapshot.

## Why this exists

The mistake was treating “SQL” as an external database connector.

The vision is:

```text
customer system
  -> browser / computer / connector
  -> downloaded or exported files
  -> immutable local source snapshot
  -> Parquet
  -> DuckDB SQL
  -> calculation result
  -> workbook / report
  -> evidence with source -> snapshot -> SQL -> result lineage
```

The customer can use QuickBooks, Xero, NetSuite, a bank portal, a spreadsheet,
or a custom system. The agent gets the data out using OpenWork browser,
computer use, files, or an API connector. Once the data is local, calculations
run only on the local snapshot.

Excel remains a first-class input and output. Parquet/DuckDB is the repeatable
calculation and audit layer.

## Removed

- PostgreSQL query operation.
- MySQL query operation.
- SQLite query operation.
- Their tests, registry entries, and operation-run allowlist entries.
- Claims that external database connections are part of core reach.

These can return only as optional source adapters if a real client needs them.
They are not the calculation layer.

## Target data model

Per client and period:

```text
finance/clients/<client>/
  snapshots/<snapshotId>/
    manifest.json
    raw/
      orders.xlsx
      bank.csv
      payroll.csv
    parquet/
      orders.parquet
      bank.parquet
      payroll.parquet
    schema.json
  duckdb/
    <snapshotId>.duckdb
  runs/
  flows/
  evidence/
```

A snapshot is immutable. A new download creates a new snapshot; it never
overwrites the prior one.

## Universal rules

- No calculation directly against a live customer system.
- No calculation against an ad-hoc file in the flow.
- Every calculation runs against a named snapshot.
- Every source file is hashed.
- Every Parquet table is hashed.
- Every SQL query is stored and hashed.
- Every result records the snapshot, query, columns, row count, and source
  lineage.
- A changed source schema pauses the flow.
- A missing source file pauses the flow.
- Excel input and output remain standard.
- No universal chart of accounts, tax schema, or period model is required.

## Phase 0 — Remove the wrong layer

Status: **done in this remediation**

- Delete PostgreSQL/MySQL/SQLite query operations.
- Remove them from the tool registry and operation-run allowlist.
- Remove their tests and docs.
- Keep `query.sql` only as a temporary in-memory table query until DuckDB
  replaces it.

Acceptance:

- No Postgres/MySQL/SQLite references in the finance surface.
- Tests pass with the remaining operations.

## Phase 1 — Snapshot and manifest

Add:

- `apps/app/src/finance/data/snapshot.ts`
- `apps/app/src/finance/data/manifest.ts`

Operations:

- `data.snapshot`
  - inputs: files, period, entity/client, source labels
  - output: snapshotId, source hashes, total bytes
  - stores immutable raw files and a manifest
- `data.inspect`
  - input: snapshotId
  - output: files, formats, columns, row counts, hashes

Storage:

- `YORAITO_DATA_DIR/<client>/snapshots/<snapshotId>/`

Tests:

- same file produces the same hash;
- changed file creates a new snapshot;
- snapshot cannot be overwritten;
- missing file fails closed;
- manifest contains no secrets.

## Phase 2 — Parquet ingestion

Add:

- `apps/app/src/finance/data/parquet.ts`

Operations:

- `data.parquet`
  - inputs: snapshotId, file, sheet/table options
  - uses DuckDB to read CSV/XLSX/JSON/Parquet/SQLite
  - writes immutable Parquet under the snapshot
  - records source hash, column names, types, row count, Parquet hash
- `data.contract` **done**
  - input: snapshotId, table, expected columns/types
  - fails on missing, extra, or changed columns

Use DuckDB, not SQLite or Postgres, for the local analytical layer.

Tests:

- CSV -> Parquet;
- XLSX sheet -> Parquet;
- duplicate column behaviour;
- type drift;
- Parquet hash stability;
- missing file.

## Phase 3 — DuckDB query with lineage

Add:

- `apps/app/src/finance/data/duckdb.ts`

Operations:

- `query.duckdb`
  - inputs: snapshotId, SQL, optional declared source tables
  - opens the snapshot DuckDB catalog read-only
  - runs one SELECT/WITH
  - returns rows, columns, query hash, snapshot hash, referenced tables/columns
- `data.lineage`
  - input: snapshotId, queryHash
  - output: source files, source rows/columns, Parquet tables, query, result hash

Replace `query.sql` in flows with `query.duckdb` once the DuckDB path is stable.

Tests:

- query returns expected totals for two months;
- source column rename pauses;
- source file hash change is detectable;
- query hash changes when SQL changes;
- result hash changes when source data changes;
- lineage names the source file and Parquet table.

## Phase 4 — Flows use snapshots

Change the flow contract:

- A flow input can be a `snapshotId`, not a raw file path.
- `table.read` remains for small ad-hoc transforms, but production flows should
  use `query.duckdb`.
- `workbook.template` writes results and preserves cell evidence.
- `report.pack` includes the snapshot manifest, Parquet hashes, SQL, and
  lineage.

Tests:

- month 1 snapshot -> flow -> workbook -> evidence;
- month 2 snapshot -> same frozen flow -> workbook -> evidence;
- referencing an old snapshot is explicit and recorded;
- mixing snapshots across clients is impossible.

## Phase 5 — Evidence

Status: **MVP done** — `query.duckdb` emits lineage and the flow runner copies
it into `manifest.dataEvidence`. The workbench shows snapshot, Parquet tables,
row granularity, resolved columns, and query hashes.

Exact row lineage is recorded for simple single-table projections. Aggregate,
join, union, and CTE queries record table-level row coverage and conservative
column lineage; they do not claim exact contributing rows.

Extend the run manifest with:

```ts
dataEvidence: {
  snapshotId: string;
  sourceFiles: Array<{ path: string; sha256: string }>;
  parquet: Array<{ table: string; path: string; sha256: string; rows: number }>;
  queries: Array<{
    stepId: string;
    sql: string;
    queryHash: string;
    sourceTables: string[];
    sourceColumns: string[];
    resultHash: string;
    rowCount: number;
  }>;
}
```

The evidence pack must let an offline verifier answer:

- which files were used;
- which Parquet tables were used;
- which SQL ran;
- which columns and rows fed the result;
- whether the files, Parquet tables, query, and result still match their hashes.

## Phase 6 — Browser/computer acquisition

Keep OpenWork browser and computer use as the acquisition layer:

- browser downloads and exports;
- computer-driven exports from desktop apps;
- Drive/email connectors;
- file picks;
- API connectors where available.

Capture continues to record acquisition steps. The data lake begins only after
the files are downloaded.

Do not try to calculate directly on a web page or a live database screen.

## Phase 7 — Reference client and pilot

Extend `reference-client`:

- September and October source files;
- each month becomes a snapshot;
- both snapshots contain different row counts and at least one schema change;
- the same frozen flow runs against both;
- evidence proves the difference and the lineage.

Acceptance:

- two snapshots;
- two workbooks;
- one flow version;
- no live system access during calculation;
- offline evidence verification passes.

## What is not required

- PostgreSQL/MySQL connectors
- a universal chart of accounts
- a universal tax engine
- a universal period-lock model
- storing client data in a central data warehouse
- calling a customer database during a flow run

## Immediate next coding slice

1. Add retention and strict client-scoping rules for snapshots.
2. Add a schema-drift exception report: expected vs actual Parquet columns, then a new snapshot / flow version. Do not resume the same run.
3. Add a read-only real-client snapshot and evidence pack.

Connectors remain source adapters only. They return data; flows decide what to
snapshot, how to map it, and what to calculate.

The test that matters:

> The same frozen flow runs on September and October snapshots, produces
> different results, and every result traces back to the source files, Parquet
> tables, SQL, and hashes.
