# Generic source, sync, document, and connector platform

Status: implementation plan
Branch: `feat/generic-source-sync`
Constraint: additive only. No `ee/` code, no OpenWork capability removal, no push.

## Goal

Make YoraitoWork a local-first ingestion and automation workbench:

- local folders, network shares, cloud drives, email attachments, and Tally can be sources;
- documents can be classified, split, OCRed, extracted, checked, and turned into tables/artifacts;
- a person or the agent can author a flow once, and the flow syncs and processes new periods;
- every step has a receipt and every source item keeps its provenance;
- writes to Tally pause for approval, write, read back, and record evidence.

The agent authors and explains. Deterministic operations execute.

## Non-goals

- No client-specific tools. Client rules live in flow data, SQL, mappings, and templates.
- No model-generated numbers or runtime SQL.
- No silent cloud fallback, no silent Tally write, no silent deletion.
- No signed/notarized Windows installer or SmartScreen work in this slice.
- No removal or rewiring of existing connector behavior.

## Current relevant capabilities

- Flow engine: freeze, run, pause, approvals, receipts, evidence, ledger, replay.
- Data: snapshots, CSV/XLSX/JSON/Parquet/DuckDB, contracts, workbook/report output.
- Documents: text PDF (PDFium/pdftotext), DOCX, text; explicit warning when a page has no text layer.
- Connectors: QuickBooks, Gusto, Plaid, Avalara, Google, Microsoft. Cloud connectors are read-only search/download; Microsoft has a small OneDrive upload.
- Desktop: local files, browser, computer use, shell, OS notifications, scheduler.
- Missing: OCR, document split/classify, Tally, cloud delta sync, folder watcher, generic source ledger, typed source inputs, capability catalog for the agent.

## Architecture

```text
Capability catalog
  ├─ what this computer can do
  ├─ what each connector can read/write/sync
  └─ which writes need approval

Source layer
  ├─ local folder / UNC
  ├─ OneDrive / SharePoint (Graph delta)
  ├─ Google Drive (changes)
  ├─ Gmail / Outlook attachments
  └─ manual upload
        ↓
Sync ledger (cursor, content hash, source provenance)
        ↓
Document pipeline
  classify → split → OCR → extract → batch
        ↓
Flow engine (freeze, run, approvals, receipts, evidence)
        ↓
Artifacts / data lake / Tally write
```

## New shared types

```ts
SourceDescriptor {
  id: "local-folder" | "microsoft" | "google" | "tally" | "manual";
  kind: "local" | "cloud" | "email" | "erp";
  canRead: boolean;
  canWrite: boolean;
  canSync: boolean;
  localOnly: boolean;
}

SourceItem {
  connectionId: string;
  scopeId: string;
  itemId: string;
  path: string;
  version?: string;
  contentHash: string;
  mimeType?: string;
  size?: number;
  modifiedAt?: string;
  localPath?: string;
  snapshotId?: string;
}

SyncState {
  connectionId: string;
  scopeId: string;
  cursor?: string;
  lastSyncAt?: string;
  status: "idle" | "running" | "ok" | "failed";
  error?: string;
  items: Record<string, SyncItem>;
}

FlowInputSlot {
  name: string;
  label: string;
  kind?: "text" | "file" | "folder" | "connection" | "date" | "select" | "month" | "output";
  options?: string[];
  description?: string;
  required?: boolean;
  shape?: string[];
}
```

Old slots without `kind` remain text. Old flows keep their hash and behavior.

`month` asks for a month (YYYY-MM) with a month picker. `output` is the folder a flow saves its results in: the
person does not have to give it. Left empty, the run creates
`<YORAITO_RESULTS_DIR or Documents/YoraitoWork results>/<client>/<flow name>/<date and time>` and passes it in; steps
write to `{{inputs.<slot>}}/<file name>`. The desktop sets the client from `YORAITO_CLIENT_NAME`.

## Generic operations

These are internal flow operations, admitted because they serve multiple flows or are trust boundaries:

- `source.sync`
- `source.list`
- `document.classify`
- `document.split`
- `document.extract_batch`
- `connector.tally.read`
- `connector.tally.write` (write, approval required)
- `connector.tally.health`

No one-operation-per-client names.

## Tally

Two transports behind one connector:

- `tally.http`: Tally Prime XML/HTTP gateway on loopback.
- `tally.file`: read exported XML, write voucher XML for manual import.

Read scope: company, groups, ledgers, stock items, godowns, batches, price levels, open orders, Day Book, vouchers, custom TDL fields.

Write scope: optional voucher creation with an idempotency key, approval gate, and read-back.

## OCR and documents

- Bundled local OCR runtime (Tesseract.js/WASM planned) plus system OCR adapters where available.
- PDF pages rasterized with PDFium.
- Return text, page, confidence, engine, and warnings.
- Classify and split using page text/templates; route uncertain documents to exceptions.
- Handwriting and signatures are flagged, never interpreted.
- Cloud OCR is opt-in only.

## Sync

- Local folder watch.
- Scheduled cloud delta polling.
- Manual sync.
- File change and interval triggers.
- Content hash dedupe; stable-file wait; retry/backoff; quarantine.
- Sync ledger and source items in evidence.

## Capability catalog

A read-only `finance.capability.list` plus UI catalog shows, for existing and new tools:

- id, kind, configured, healthy;
- read/write/sync/OCR support;
- side effects and approval requirement;
- scopes and local-only status;
- no secrets.

## Execution slices

1. Plan, capability catalog, typed flow inputs.
2. Source model, sync ledger, local folder source.
3. Desktop watcher and source-change trigger.
4. Microsoft/SharePoint and Google delta.
5. Email attachment sync.
6. OCR, classify, split, batch extraction.
7. Tally read and fake XML server.
8. Tally write, approval, read-back.
9. Connection/source UI, exceptions, evidence.
10. Packaging, Windows smoke, docs, full regression.

## Test matrix

- unit: capabilities, sync dedupe, typed inputs, OCR selection, split, Tally XML.
- integration: local folder → flow → workbook/evidence; fake Graph delta; fake Tally read/write.
- regression: existing flow hash/version behavior; old inputs; existing connectors; plain OpenWork.
- packaging: OCR assets, Windows paths, Tally loopback, no non-loopback connections by default.

## Implementation status

- Capability catalog and `finance.capability.list`: done, covering existing connectors, flows, local sources, OCR, and Tally.
- Typed flow inputs and Flows UI: done for text, file, folder, connection, date, and select.
- Local folder sync, content-hash dedupe, source ledger, and sync history: done.
- Desktop folder watcher, source-change flow trigger, and Flows watcher UI: done.
- Microsoft/SharePoint and Google Drive delta sync, plus Gmail/Outlook attachment sync: done.
- Local Tesseract.js OCR, PDF rasterization, classification, PDF splitting, and batch extraction: done and packaged.
- Tally HTTP/XML and XML-file transports; masters, stock, batches, orders, vouchers; approved optional write with idempotency and read-back: done.
- Flows capability/source/watch UI, source sync history, and source evidence in the Run panel: done.
- OCR packages and notices are copied into the finance sidecar during packaging.
- Verification: Flows suite 284 pass; Finance suite 448 pass / 1 skip; app and Electron typecheck; renderer build; packaged macOS chat, Flows, Tally/capability, and OCR smoke checks.
- Remaining rollout item: signed/notarized Windows packaging and SmartScreen handling are deferred, as agreed.

## Definition of done

- A person can point at a local folder or SharePoint/Drive source and run a frozen flow.
- The flow processes only new/changed files and keeps provenance.
- Image PDFs can be OCRed locally; uncertain documents pause for review.
- Tally can be read and approved writes can be posted to optional vouchers and read back.
- The agent can list capabilities and author flows using them.
- Existing app behavior and tests remain green.
