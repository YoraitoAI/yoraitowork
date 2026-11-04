# Flow Engine Plan — Versioned Processes, Not Tool Sprawl

| | |
|---|---|
| Status | Slice 1 implemented, 2026-10-31 |
| Supersedes | The “one typed tool per finance capability” rule in `AGENTS.md` |
| Companion | `OPENWORK-AGENT-NATIVE-ACCOUNTING.md` — the long-form repeatability architecture |
| Reference | `a public close-automation repository` — the Elite Research close |
| Base | OpenWork MIT core |

> **Decision:** the unit of business automation is a **Flow**, not a tool. Tools are small, reusable **Operations**. A client process is versioned data, not new code. A run is an immutable evidence record. The model authors and explains; it does not calculate or change a frozen process at runtime.

## 0. Current implementation (slice 1)

Built in `openwork`:

| Piece | Location |
|---|---|
| Operation registry with `exposure` | `apps/app/src/finance/tools/registry.ts` |
| Generic table operations | `apps/app/src/finance/operations/table.ts` |
| Workbook/artifact/check operations | `apps/app/src/finance/operations/artifact.ts` |
| Flow schema, freeze, store, runner | `apps/app/src/finance/flows/` |
| Model-facing flow tools | `finance.flow.freeze/list/get/run/run_stored` |
| Persistent flow/run/approval paths | `YORAITO_FLOW_DIR`, `YORAITO_RUN_DIR`, `YORAITO_RUN_STATE_DIR`, `YORAITO_APPROVAL_DIR`, `YORAITO_JOURNAL_APPROVAL_DIR` |
| Elite revenue fixture | `apps/app/test-fixtures/flows/elite-revenue.flow.json` |
| Topological DAG execution | `topologicalOrder` in `flows/runner.ts`; cycle detection |
| SQL operation | `operations/sql.ts` using isolated in-memory SQLite |
| Document extraction | `operations/document.ts`; UTF-8, embedded PDFium wasm, `pdftotext` fallback |
| Flow inspection/approval tools | `finance.flow.runs/run_get/run_state/approvals/approve` |
| Draft and replay | `finance.flow.draft`; cached step replay keyed by flow/step/input hash |
| Recorder | Observed operation calls + slot bindings → draft flow |
| Evidence | `finance.flow.evidence`, `evidence_export` (JSON/ZIP/PDF), `verify`, and automated offline verifier |
| Decisions | `decision.save/get/list/record/apply`; versioned stored tables; workbench list and record action |
| Input contracts | `table.read` typed columns; missing/type mismatch fails closed |
| No free numbers | Flow workbook values must come from prior outputs/inputs |
| Repair | `finance.flow.repair` patches a step into a new draft; changed flows freeze as new versions |
| Workbench run | Stored flow Run action with explicit input JSON |
| Flow authoring panel | Persisted agent drafts, mapping editor, step/check/approval review, SQL toggle, freeze |
| Workbench run detail | File pickers, step timeline, artifacts with reveal, exceptions, evidence, replay comparison |
| Scheduler | Desktop timer, persistent schedules, startup catch-up, needs-input state, notifications, workbench UI |
| Browser replay | In-app recorder, demonstration-to-flow converter, CDP replay, screenshots in evidence |
| Workbook templates and reports | Template cell writes preserve styles/formulas, cell evidence links to step receipts, ZIP/PDF report packs |
| Local actor and roles | OS principal, role model, reviewer-only approvals, OS-protected HMAC decision signatures, journal signature verification, and evidence-pack verification |
| Multi-client isolation | Client registry, active client, per-client storage/credentials/schedules, chat MCP symlink, legacy migration, packaged isolation test |
| MLX local authoring | Bounded local prompt, thinking off, schema validation, workbench local draft, verified with Qwen3.5-4B MLX |
| Full app e2e | Five packaged Playwright flows covering shell, local draft, workbench, browser, connectors, clients |
| Release packaging | Ad-hoc DMG/ZIP, SHA-256 and update manifest, optional Developer ID/notary path |
| Data lake | Snapshot, Parquet, DuckDB query, packaged verification, reference-client flow, lineage, manifest data evidence, snapshot browser, lineage export, data.ingest, report lineage, browser download handoff, connector records |
| Capture-to-flow | Session tool capture, redaction, finance/CSV/artifact/browser adapters, snapshot/Parquet/DuckDB plan, shell, computer programs and semantic/coordinate actions, browser upload/check/scroll, human steps, reference-client replay, input suggestions, validated drafts, workbench capture, source metadata |
| Authoring handoff | Description input opens a new agent chat |
| QBO transactions | Entity/date-range search with fake-server test |
| Payroll, bank, tax | Gusto payroll reads, Plaid bank feeds, Avalara tax calculation with fake-server tests |
| Connector credentials | Encrypted OS-store credentials, redacted renderer status, environment injection, restart test |
| OAuth and health | Loopback OAuth callback with state/PKCE, token exchange/refresh, scope storage, read-only provider health checks |
| Legacy deletion | statement/bank/calc/local-model/recipe tool wrappers and the recipe subsystem removed; MCP exposes 34 tools |
| Yoraito app mark | `resources/icons/yoraito.*`, favicon, `BrandMark` SVG |
| Flow workbench surface | Sidebar `Flows` opens the review/approval/resume page; no `/flows` route |
| UI-only approval | Main-process file approval; model-facing approve tool removed; MCP exposes 33 tools |
| Scenario factory | `flows/scenario.ts`; revenue, payroll, journal-approval flows |
| Multi-flow e2e | `test:flows-e2e`; three flows, approval, resume, ledger |
| Hash-chained run ledger | `flows/ledger.ts`; `YORAITO_LEDGER_PATH` |

Proven now:

- a flow can read a CSV with a preamble, map columns, dedupe, group, check totals, and write an XLSX workbook
- the same flow produces a run manifest with per-step input/output hashes
- a changed frozen hash, input shape, or failed check pauses/fails closed
- a write step without an approval gate is rejected by validation
- a write pauses with a payload-bound approval; `flow.approve` records the second actor; `flow.resume` executes it
- paused run state and approvals persist across store instances
- journal approvals now use the same persistent file store via `FileApprovalStore`
- the packaged sidecar exposes the flow tools and still passes the zero-network smoke test
- a dependency cycle is rejected; a step declared after its dependency is scheduled correctly
- `query.sql` runs a read-only SELECT against isolated in-memory SQLite (Node); `document.extract` reads text and PDFs through local `pdftotext`
- run start, each step, pause, approval, resume, failure, and completion append a hash-chained ledger event; tampering is detected

Not built yet:

- OCR for scanned PDFs and images
- flow review/approval **UI interaction test** (the page and desktop IPC compile; the sidebar state surface has not been driven by an automated UI test)
- true principal authentication (the UI uses the OS username, but there is no password/session binding) for approvals
- deleting the remaining legacy wrappers (done)
- flow UI for review, approval, and artifact inspection
- authenticated local actor identity for approvals (the current approver is a local string, not an authenticated principal)

## 1. Why the current direction is wrong

The Elite Research close exposes the problem:

- opening reversals
- payroll reconciliation
- three bank reconciliations
- five revenue channels
- delivered/undelivered revenue
- Quantum receivable roll-forward
- commissions, legal, prepaid, software amortization
- inventory, COGS, GRIR
- sales tax
- final review and reporting pack

If each of those becomes a `finance.elite.*` or `finance.close.*` tool, then every new client needs new code, new tests, and new model tools. That is a consulting codebase with a chat UI, not a product.

The current 34-tool registry was a useful prototype. It is now a **transitional inventory**. We keep the reusable operations, fold the rest into flows, and stop adding client-specific tools.

## 1. What already exists and should be reused

| Asset | What it gives us | Decision |
|---|---|---|
| `openwork/apps/app/src/finance/tools/registry.ts` | Typed Zod input/output, side-effect labels, MCP descriptors | Keep; split into internal operations and model-facing flows |
| `openwork/apps/app/src/finance/recipes/schema.ts` | Versioned steps, input slots, frozen hash | Keep; extend into `FlowDefinition` |
| `openwork/apps/app/src/finance/recipes/runner.ts` | Hash check, missing-input and shape-drift pause, cached/plan replay, step receipts | Keep; extend from linear recipe to DAG flow |
| `openwork/apps/app/src/finance/recipes/recorder.ts` | Record a successful call sequence into a versioned recipe | Keep; make it the “teach once” capture path |
| `openwork/apps/app/src/finance/approvals/store.ts` | Payload-bound approvals, four-eyes, commit verification | Keep the contract; replace the in-memory store with a persistent one |
| `openwork/apps/app/src/finance/journal/workflow.ts` | Propose → approve → commit → receipt | Generalize into the flow write rail |
| `openwork/apps/app/src/finance/bank-rec/matcher.ts` | Deterministic matching and exception classes | Generalize to `reconcile.match` with configurable keys/tolerances |
| `openwork/apps/app/src/finance/analysis/` | Reusable calculation library | Keep as internal calculation operations; do not expose each as a model tool |
| `openwork/packages/workbook/src/xlsx-workbook.ts` | Bounded XLSX read/write | Use now for flow artifacts; do not write another Excel writer |
| `openwork/packages/documents/` | Office editing surface | Reuse later for workbook UI; not required for the first flow |
| `openwork/packages/remote-sessions` | Journal/receipt/idempotency pattern | Reuse the pattern for run events and write receipts |
| `openwork/apps/server/src/audit.ts` | Append-only JSONL audit | Starting point; not audit-grade by itself |
| `openwork/packages/automations/src/engine.ts` | Admission, ordered events, receipt reattachment | Reuse the contract for flow admission/resume |
| `openwork/apps/app/src/finance/mcp/server.ts` | MCP exposure | Keep as a thin adapter; stop registering every operation |

## 2. Terms

| Term | Meaning |
|---|---|
| **Operation** | A typed, reusable primitive: read table, run SQL, reconcile, write workbook, propose journal. Code. |
| **Flow** | A versioned process definition: inputs, steps, operation references, parameters, checks, approvals, outputs. Data. |
| **Run** | One immutable execution of one flow version with one input snapshot. |
| **Step** | One node in a flow, with input hash, output hash, checks, and status. |
| **Gate** | A deterministic post-condition that must pass. No model thresholds. |
| **Approval** | A human decision bound to the exact action payload hash. |
| **Evidence** | The run manifest, step receipts, artifacts, approvals, and ledger chain. |
| **Pack** | A collection of flows, skills, templates, checks, and connector requirements for a domain. |

Every business process must reduce to these terms. If it cannot, the design is wrong.

## 3. Target structure

Start inside the existing finance layer; extract packages only when there is a second consumer.

```
openwork/apps/app/src/finance/
  operations/          # generic primitives; code
    table/
    sql/
    reconcile/
    calc/
    workbook/
    document/
    journal/
  flows/               # definition, validation, freeze, compiler
  runs/                # runner, checkpoints, replay, run store
  evidence/            # receipts, manifests, artifact store
  approvals/           # persistent action-bound approval store
  connectors/          # QBO, email, Drive, banks, payroll
  mcp/server.ts        # model-facing flow and boundary tools only

openwork/packages/
  workbook/            # existing XLSX read/write
  documents/           # existing Office editor
  ...
```

The flow runner stays separate from React. It must be usable by the MCP sidecar, tests, and the UI.

## 4. Operation catalog

Only add an operation when it is reusable across multiple flows or it is a trust boundary.

### Data in

- `table.inspect` — file type, sheets, header row, encoding, row/column profile.
- `table.read` — CSV/TSV/XLSX/table to a bounded dataset.
- `table.map` — source columns to semantic roles, with confidence and saved mapping.
- `table.normalize` — dates, currencies, blanks, IDs, signs.
- `table.dedupe` — explicit key, keep rule, duplicate report.
- `table.filter`, `table.join`, `table.group`, `table.sort` — deterministic transforms.
- `query.sql` — reviewed SQL over the run’s datasets and read-only connector snapshots.
- `document.extract` — PDF/OCR to tables/text, with source coordinates.

### Reconcile and calculate

- `reconcile.match` — configurable keys, dates, amounts, tolerances, exception classes.
- `calc.formula` — bounded formula evaluation.
- `calc.receipt` — source values, formula/method, cached vs recalculated, engine, hash.

### Output

- `workbook.read` / `workbook.write` — use `@openwork/workbook`.
- `artifact.write` — content-addressed file/attachment.
- `report.pack` — compose approved artifacts and QBO statements into a pack.

### Trust boundary

- `journal.propose` / `journal.approve` / `journal.commit`.
- `connector.read` / `connector.propose` / `connector.commit` / `connector.verify`.
- `file.hash`.
- `check.*` — balanced, totals, row counts, period, duplicates, tie-out.

`finance.analysis.*` remains an internal calculation library. It is not a set of model tools.

## 5. Flow definition

```json
{
  "schemaVersion": 2,
  "id": "elite-revenue",
  "name": "Elite Research revenue working",
  "version": 1,
  "pack": "close",
  "inputs": [
    { "name": "orders", "kind": "file", "role": "orders", "required": true, "shape": ["Order ID", "Paid At", "Delivered At", "Payment Method", "Subtotal"] },
    { "name": "priorUndelivered", "kind": "file", "role": "prior_undelivered", "required": true },
    { "name": "periodStart", "kind": "date", "required": true },
    { "name": "periodEnd", "kind": "date", "required": true }
  ],
  "steps": [
    { "id": "orders", "op": "table.read", "params": { "file": "{{inputs.orders}}", "headerRow": 3 } },
    { "id": "mapped", "op": "table.map", "needs": ["orders"], "params": { "data": "{{steps.orders.rows}}", "mapping": "orders_v1" } },
    { "id": "deduped", "op": "table.dedupe", "needs": ["mapped"], "params": { "data": "{{steps.mapped.rows}}", "key": "order_id" } },
    { "id": "classified", "op": "query.sql", "needs": ["deduped"], "params": { "sql": "revenue_classify_v1", "data": "{{steps.deduped.rows}}" } },
    { "id": "combined", "op": "query.sql", "needs": ["classified"], "params": { "sql": "revenue_prior_undelivered_v1" } },
    { "id": "revenue", "op": "query.sql", "needs": ["combined"], "params": { "sql": "revenue_pivot_v1" } },
    { "id": "journal", "op": "journal.propose", "needs": ["revenue"], "params": { "journal": "{{steps.revenue.journal}}" } },
    { "id": "checks", "op": "check.post_conditions", "needs": ["journal"], "params": { "checks": ["balanced", "channel_totals", "order_count"] } },
    { "id": "approval", "op": "approval.request", "needs": ["checks"], "params": { "action": "journal.post" } },
    { "id": "revenueWorkbook", "op": "workbook.write", "needs": ["revenue"], "params": { "sheets": "{{steps.revenue.sheets}}" } }
  ],
  "outputs": [
    { "name": "revenueWorkbook", "kind": "artifact" },
    { "name": "journalProposal", "kind": "approval" }
  ],
  "frozenHash": "sha256:..."
}
```

Flow rules:

- Step parameters may reference inputs or prior step outputs only.
- SQL is named and versioned, not generated at execution time.
- The model may propose the flow; it cannot change a frozen flow silently.
- A new mapping, SQL change, or operation change creates a new flow version.
- Every step gets an input hash, output hash, and receipt.
- A flow cannot contain an unapproved write step after a read step with no gate.

## 6. Runner semantics

### Statuses

`draft → frozen → running → waiting_for_approval → completed | failed | cancelled`

### Execution

1. Verify the frozen hash.
2. Snapshot inputs and compute hashes.
3. Resolve input mappings and fail on missing/shape drift.
4. Execute ready steps in dependency order.
5. Write each step receipt before the next dependent step.
6. Run deterministic gates.
7. At approval steps, persist state and stop.
8. On resume, verify the approval is on the ancestor review step and the payload hash still matches.
9. Commit writes only through the connector write rail with an idempotency key.
10. Emit the run manifest and artifact index.

### Persistence

Use files first, under the app’s own data root:

```
<userData>/finance/flows/<flow-id>/<version>.json
<userData>/finance/runs/<run-id>/manifest.json
<userData>/finance/runs/<run-id>/steps/<step-id>.json
<userData>/finance/runs/<run-id>/artifacts/
<userData>/finance/approvals/<approval-id>.json
```

Move to SQLite when concurrent runs or querying demand it. Do not use the shared OpenCode DB.

### Replay modes

| Mode | Model | Guarantee |
|---|---|---|
| `verify` | no | Recompute hashes and chain |
| `replay_cached` | no | Reuse approved step results for identical inputs and schema |
| `replay_plan` | no for deterministic steps | Same frozen plan, fresh inputs |
| `rerun` | only judgment steps | New model call; manifest records it |

Writes are never replayed. A write must be idempotent and read back.

## 7. Authoring

Two tracks, one format:

### Describe / draft

User describes the process or pastes a scope.

The agent produces a draft flow using the operation catalog. It may propose SQL and mappings, but the draft is not executable for writes until a human reviews and freezes it.

### Record

A successful exploratory run is captured into a draft flow:

- operation calls
- inputs and mappings
- SQL
- checks
- artifacts
- approvals

The recorder already exists for linear recipes; extend it to capture table/SQL/workbook operations.

### Validation before freeze

- every operation exists
- every input slot is typed
- every step reference resolves
- every output is produced
- every gate is deterministic
- every write has an ancestor approval
- no client name appears in an operation name
- fixtures cover the happy path and one drift case

## 8. Model-facing surface

The model should see flows, not the internal catalog.

Keep model-facing tools small:

- `finance.flow.list`
- `finance.flow.get`
- `finance.flow.draft`
- `finance.flow.freeze`
- `finance.flow.run`
- `finance.flow.status`
- `finance.flow.resume`
- `finance.run.evidence`
- `finance.approval.request`
- `finance.approval.decide` (UI/authorized actor, not agent self-approval)

Boundary tools that must remain directly callable:

- journal propose/commit
- connector read/propose/commit
- file read/hash

Internal operations are called by the flow runner. They are not all advertised to the model. This restores tool selection quality and prevents a 60-tool prompt.

Exploratory chat remains possible through OpenWork’s file, terminal, and browser tools. Exploratory work is explicitly labelled one-off and cannot claim audited repeatability until it is frozen into a flow.

## 9. Migration of the current tools

Do not delete working code before its flow replacement is proven.

| Current | Decision |
|---|---|
| `finance.statement.parse` | Internal `table.read`/`table.map` operation |
| `finance.bank_rec.match` | Internal `reconcile.match` operation |
| `finance.calculation.receipt` | Internal `calc.receipt` operation |
| `finance.analysis.*` | Internal calculation library; hidden from the model |
| `finance.local_model.*` | Internal model utility; not a flow step unless explicitly marked agent |
| `finance.quickbooks.*` | Connector boundary; keep |
| `finance.journal.*` | Trust boundary; keep |
| `finance.email.*`, `finance.drive.*` | Connector boundary; keep |
| `finance.recipe.*` | Legacy; migrate to `flow.*`; keep compatibility until the flow runner ships |

Add an `exposure` field to registrations:

```ts
type Exposure = "flow" | "agent" | "internal";
```

The MCP adapter registers only `flow` and approved `agent` tools. Everything else remains callable by the flow runner and tests.

No new `finance.<client>.*` or `finance.<process>.*` tools.

## 10. First flows

These are **pilot scenarios authored in chat**, not shipped client-specific flows.

### Flow 1 — Revenue working (pilot fixture)

Inputs: current orders, prior-month undelivered, period start/end.

Steps:

1. read orders with header detection
2. map columns
3. dedupe on order ID
4. split delivered/undelivered at period end
5. join prior undelivered and reclassify delivered
6. pivot by payment channel
7. build revenue and deferred-revenue journal proposal
8. run gates: debits = credits, channel totals, order count, period
9. request approval
10. write revenue workbook
11. store artifacts and receipts

No `finance.elite.revenue` tool. This is a flow over shared operations.

### Flow 2 — Opening reversals (pilot fixture)

Inputs: prior trial balance or QBO balances.

Steps: read → map account names → match reversal roles → extract balances → propose reversal JEs → check balanced/cleared → approval → workbook.

### Flow 3 — Bank reconciliation (pilot fixture)

Inputs: bank statement, ledger export or QBO transactions, account role.

Steps: read → map → normalize → match → classify exceptions → check balances → approval → workbook.

The existing matcher becomes the operation; the flow handles multiple accounts.

## 11. Delivery sequence

### Slice 0 — Contracts and exposure

- Replace the old “one tool per capability” rule.
- Add the flow/operation/run contracts.
- Add an audit of current tool exposure.
- Exit: no new client-specific tool can be added without an ADR.

### Slice 1 — Generic operations

- `table.inspect/read/map/normalize/dedupe`
- `query.sql`
- `workbook.write` using `@openwork/workbook`
- `artifact.write`
- tests for header detection, mapping, dedupe, SQL, workbook output
- Exit: a CSV can be read, transformed, written to a workbook, and hashed without a domain tool.

### Slice 2 — Flow runner

- `FlowDefinition`, validation, freeze
- linear execution first; dependency DAG second
- persistent run store, step receipts, manifest
- resume and drift pause
- Exit: the same flow + same inputs produces the same hashes; a renamed column pauses.

### Slice 3 — Trust rail

- persistent approvals
- ancestor-bound write authorization
- journal and QBO write receipts
- hash-chained run events
- Exit: an unrelated approval cannot authorize a write; replay never re-posts.

### Slice 4 — Authoring

- record a successful run into a draft flow
- compile a scope into a draft flow
- review/freeze UI
- Exit: the same process authored by recording and by JSON produces equivalent flows.

### Slice 5 — Elite revenue pilot

- one flow, real fixture files
- workbook + JE proposal + checks + approval
- Exit: two months run through one flow; drift and duplicate cases fail closed.

### Slice 6 — Elite opening reversals and bank reconciliation

- second and third flows
- prior-month carry-forward
- multi-account output
- Exit: three Elite phases run without client-specific operations.

### Slice 7 — Connectors and packs

- QBO transaction search, Gusto, bank, Avalara
- keychain-backed credentials
- pack packaging and scheduling
- Exit: a new client can add a close flow without application code.

## 12. Definition of done for a flow

1. It has a typed input contract and fixture files.
2. It uses only shared operations.
3. It has a frozen hash and a run manifest.
4. Every step has a receipt.
5. Every write has an ancestor approval and read-back.
6. It passes a happy path, a schema-drift case, and a failed-gate case.
7. The same inputs reproduce the same hashes.
8. It can be run from chat and from the UI.
9. It produces at least one artifact.
10. It contains no client name in code.

## 13. What we will not do

- We will not add 14 tools for Elite.
- We will not add a tool named after a client, phase, or deliverable.
- We will not let the model generate SQL during a production run.
- We will not re-key workbook numbers through the model.
- We will not port LangGraph, FastAPI, Celery, Prisma, or the design partner runtime.
- We will not remove OpenWork capabilities.
- We will not call exploratory chat output “repeatable” or “audited” until it is frozen into a flow.

## 14. Success test

A new client close is a **flow file plus fixtures**, not a code change.

If adding the next process requires a new `finance.*` tool, the abstraction has failed.
