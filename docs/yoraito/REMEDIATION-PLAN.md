# Remediation Plan — Yoraito on OpenWork

| | |
|---|---|
| Status | Phase 0 complete; Phase 1/2 in progress |
| Scope | Turn the current flow-engine fragments into a coherent, user-authored accounting product |
| Base | OpenWork MIT core |
| Canonical rules | `AGENTS.md` |
| Long-form architecture | `OPENWORK-AGENT-NATIVE-ACCOUNTING.md` |
| Implementation notes | `FLOW-ENGINE-PLAN.md` |

> **Correction:** Yoraito does **not** ship a predefined “Elite Research Revenue” flow. A client process is authored by the user in OpenWork chat, proposed by the model, reviewed, frozen, and then run. Test fixtures may model a scenario, but no client-named flow is a product artifact.

## 0. What we are building

A user opens OpenWork chat and says:

> “Close Elite Research for February. Here are the orders, prior undelivered file, trial balance, bank statements, payroll report, and inventory file. Build the revenue and reconciliation steps, show me exceptions, and prepare the journals for approval.”

The model:

1. asks for missing files;
2. inspects schemas;
3. proposes a flow draft;
4. maps columns;
5. proposes SQL and checks;
6. identifies approval points;
7. runs the deterministic flow;
8. surfaces exceptions;
9. asks for human approval before writes;
10. produces workpapers and evidence.

The model does not calculate the numbers. The flow runner executes typed operations. Every step has a receipt.

## 0.2 Current status against the external checklist

| Item | Status |
|---|---|
| Flow authoring UI | Complete: chat handoff, persisted drafts, input/step/mapping/check/approval review, SQL toggle, validate/freeze |
| Workbench completion | Coding complete; Playwright workbench test created, not run |
| No-free-numbers enforcement | Built for flow workbook outputs; literal values are rejected |
| Input contracts and repair | Complete: typed contracts, drift failure, `finance.flow.repair`, versioned drafts |
| Decision tables | Partial; apply exists, storage/UI pending |
| Evidence pack | Complete: JSON/ZIP/PDF export and automated offline verifier test |
| Local scheduler | Complete: persistent schedules, desktop timer, startup catch-up, needs-input state, notifications, workbench UI, tests |
| Browser demo to flow | Complete: in-app recorder, parameter/field review, flow converter, CDP replay in the built-in browser with fallback Chrome, screenshots in run evidence |
| Connector adapters | Complete for code and fake-server tests: QBO read/write, Gusto payroll, Plaid bank feed, Avalara tax, Gmail/Drive and Outlook/OneDrive, OAuth PKCE/state callback, refresh-token storage, connector health checks, production/sandbox URL switching, OS secure credential storage. Real provider sandbox credentials remain |
| Excel/report pack | Complete: workbook templates preserve styles/other sheets, cell-level evidence in run manifests, ZIP/PDF report packs |
| Local actor and roles | Complete: OS principal, admin/preparer/reviewer/auditor roles, reviewer gate, HMAC-signed and independently verified flow and journal approvals, role-bound evidence |
| Multi-client model | Complete: client registry and switcher, per-client flows/runs/evidence/approvals/schedules/connectors, active-client symlink for chat MCP, legacy migration, isolation e2e |
| MLX authoring | Complete: compact local flow-authoring path, thinking disabled, prompt/token guards, verified with Qwen3.5-4B MLX; authored document flow runs against text and PDF fixtures |
| Full app Playwright e2e | Complete: packaged shell/chat surface, local draft, freeze/run/evidence, browser recording, connector persistence, client isolation |
| Data lake | Snapshot, Parquet, DuckDB query, hashes, reference-client flow, packaged verification, row/column lineage, manifest data evidence, snapshot browser, lineage export, data.ingest, report lineage, browser download handoff, connector records |
| Capture-to-flow | Partial: session tool capture, finance/CSV/artifact/browser adapters, read-only SQLite, automatic input suggestions, validated capture drafts, workbench capture UI, capture evidence; program and element-level computer use are supported with explicit session input and approval; browser handoff is a human flow step; natural-language extraction remains non-replayable; external database query operations were removed; the intended calculation layer is local Parquet + DuckDB |
| Packaging | macOS ad-hoc DMG/ZIP pipeline complete; Windows x64 cross-build verified as a portable ZIP with DuckDB Windows bindings; Windows CI workflow targets NSIS. Windows helpers require the Windows CI runner. Signing/notarization remain blocked on credentials |

Current next slice: a real-client read-only pilot; no new generic operations unless the pilot proves a gap.

## 1. Non-negotiable product rules

1. OpenWork remains the shell and agent runtime.
2. No client-specific tools or shipped client-specific flows.
3. A flow is data, not code.
4. The model authors, explains, and handles exceptions.
5. The runner executes frozen flows.
6. Writes are propose → approve → commit → read-back → receipt.
7. Every material number has source, method, check, approval, and evidence.
8. No silent drift.
9. No second runtime, no new ERP, no module-grid dashboard.
10. No feature is called complete without a real app test, scenario factory, and recorded demo.

## 2. Current state

### Working foundation

- standalone YoraitoWork app
- isolation, packaging, local-only network policy
- OpenWork chat/files/browser/terminal
- local model path (Ollama and MLX verified; guarded MLX launcher and prompt/token guards)
- typed operation registry
- table, workbook, artifact, SQL, document operations
- flow freeze/run/state/approval/resume/ledger
- persistent flow and journal approvals
- hash-chained run events
- brand mark and app icon
- 131 finance tests and packaged flow e2e

### Current verification

- Packaged app shell and first-run workspace: verified.
- Packaged app chat: verified with Ollama `qwen2.5:3b`; first response ~27s.
- Packaged workbench: sidebar → Flows → pending approval → Approve → Resume → completed run verified.
- Workbench component test covers Draft/Freeze presence, stored-flow Run, Approve, and Resume bridge calls.
- Packaged sidecar PDFium extraction: verified against the Elite SOW PDF; bundled wasm is present.
- Flow evidence tools: `finance.flow.evidence` and `finance.flow.verify` return manifest, approvals, ledger events, and chain verification.
- `decision.save/get/list/record/apply` provide persistent, versioned decision tables.
- `table.read` accepts typed column contracts and fails on missing columns or type drift.
- Flow `workbook.write` rejects any numeric cell not found in prior step outputs or inputs.
- Freezing a changed flow allocates a new version; it does not overwrite the prior version.
- `finance.flow.evidence_export` writes hashed JSON, ZIP, or PDF evidence packs (manifest, approvals, ledger, verification).
- `verify:evidence` verifies JSON/ZIP packs offline, including ledger chain integrity.
- Workbench flows now expose a Run action; input slots use an explicit JSON prompt.
- Chat is disabled while the selected workspace is not ready, closing the early-send race.
- Flow engine: 131 finance tests, one skipped, typecheck/build pass.
- Flow e2e: revenue, payroll, journal approval/resume, and ledger events pass.
- Model-driven draft: fake-model OpenCode test passes.
- MLX: guarded server preflight, RSS ceiling, prompt-cache bound, KV quantization, prompt-character guard, token cap, and Qwen3.5-4B authoring verified. A local Qwen-authored document flow ran successfully against text and PDF fixtures.

### Current gaps

- No user-facing flow authoring from chat.
- No recording of a successful chat run into a flow.
- Recipes were deleted; their recorder/replay semantics were not yet absorbed.
- No cached replay or plan replay in the flow engine.
- Workbench UI is implemented but its sidebar interaction is not automatically tested.
- No true authenticated actor; approval uses a local string.
- QBO transaction search is built and fake-server tested; real sandbox credentials remain.
- No Elite close pack authored through the product.
- No Office/report-pack builder.
- No notarized release.
- `AGENTS.md` and plans have drifted from the implementation.

## 3. Target flow lifecycle

```
User describes process
        ↓
Model drafts FlowDefinition
        ↓
Schema + mapping + SQL + checks preview
        ↓
User reviews and freezes
        ↓
Run frozen flow with inputs
        ↓
Deterministic operations + step receipts
        ↓
Checks pass → approval gate
        ↓
Second actor approves exact payload
        ↓
Commit / workbook / artifact
        ↓
Evidence + ledger + run manifest
        ↓
Next period: cached or plan replay
```

A flow is frozen by hash. Any edit creates a new version. A run pins the version.

## 4. Phase plan

### Phase 0 — Stabilize and remove contradictions — COMPLETE

**Goal:** one process model, one model-facing surface, no dead or contradictory architecture.

Tasks:

- Restore the deleted recipe engine code from `5d6c6ce^` into the repository.
- Do **not** restore `finance.recipe.*` as a parallel MCP family.
- Document that recipe recorder/replay will be ported into the flow engine.
- Rename the `elite-revenue` test fixture to a generic scenario fixture.
- Remove client-specific product language from `FLOW-ENGINE-PLAN.md` and `AGENTS.md`.
- Reconcile the “34 internal tools” wording with the actual 33-tool MCP surface and deleted wrappers.
- Keep the workbench but remove any broken route dependency.
- Freeze the operation catalog: no new operations until Phase 1 exit.
- Record the current known gaps in `REMEDIATION-PLAN.md`.

Exit criteria:

- one canonical flow concept
- one canonical model-facing surface
- no client-named product flow
- docs match code
- tests/typecheck/build pass

### Phase 1 — Restore authoring and replay — IN PROGRESS

**Goal:** a user can create a repeatable process from chat, not by hand-writing JSON.

Tasks:

- Port recipe input slots into `FlowDefinition`.
- Port recipe recorder into `flows/recorder.ts`.
- Port cached replay and plan replay into `flows/replay.ts`.
- Built `finance.flow.draft`: validates without saving.
- Built cached step replay keyed by flow, step, and input hash.
- Ported a flow recorder: observed calls + explicit slot bindings → valid draft flow.
- Added model-driven draft test: OpenCode + finance MCP → `finance.flow.draft`.
- Add `finance.flow.draft`:
  - accepts a scope description and optional sample schemas
  - produces a draft flow or a structured plan
  - never executes writes
- Add `finance.flow.validate`:
  - operation existence
  - input/output references
  - DAG validity
  - gates
  - write approval ancestry
  - missing outputs
- Add draft/frozen status to the flow model.
- Add `finance.flow.freeze` review payload.
- Keep all production SQL in the flow; the model cannot generate SQL at run time.

Exit criteria:

- user describes a bank reconciliation;
- model drafts it; **(draft path tested with OpenCode + fake model)**
- user reviews and freezes it;
- flow runs on two different months; **(cached replay tested)**
- no new accounting tool was added.

### Phase 2 — Replay and drift

**Goal:** the next period does not require the model to redo the process.

Tasks:

- ClickHouse/SQLite-backed replay cache, or file-backed v1.
- Key on flow hash + input hashes + schema fingerprints.
- Cached replay for identical inputs.
- Plan replay for new inputs.
- Drift pause on changed columns/dtypes.
- Replay never re-executes writes.
- Compare output hashes and show diff.
- Add replay status to the workbench.

Exit criteria:

- same flow, new month, cached/plan replay;
- renamed column produces a visible pause;
- a changed frozen flow cannot reuse prior approvals.

### Phase 3 — Human workbench and actor

**Goal:** an accountant can use the flow without the terminal or raw JSON.

Tasks:

- Flow list / draft / frozen library.
- Run input picker.
- Schema preview and column mapping confirmation.
- Step timeline with receipts.
- Artifact viewer/download.
- Approval card with exact payload hash.
- Resume after approval.
- Failure and drift view.
- OS-backed local actor.
- Role policy: preparer cannot approve; agent cannot approve.
- Automated sidebar → workbench → run → approve → resume test.

Exit criteria:

- one flow runs end to end in the packaged app;
- approval is a human UI action;
- no launch-only manual verification.

### Phase 4 — Operation completeness

**Goal:** the operations needed by close flows exist and are reusable.

Tasks:

- `reconcile.match` as a generic operation.
- `journal.build` / journal line generation.
- `workbook.template` support.
- **PDF text extraction is built with embedded PDFium and bundled wasm**; packaged sidecar PDF extraction verified. OCR for scanned pages remains.
- Formula recalculation via LibreOffice or built-in engine.
- Bank/payroll/trial-balance schema mappings.
- No client-specific operations.

Exit criteria:

- a bank reconciliation flow is authored entirely from chat;
- a payroll variance flow is authored entirely from chat;
- a revenue/deferred-revenue flow is authored entirely from chat.

### Phase 5 — Elite pilot as a user-authored flow

**Goal:** prove the product on the real Elite Research close, without shipping a predefined client flow.

Tasks:

- user supplies February files;
- model drafts opening reversals, revenue, bank rec, payroll, inventory, accruals, sales tax, reporting;
- user reviews/freezes each flow;
- run and fix only flow data/operations;
- no `finance.elite.*`; no client code paths;
- produce workbook, JEs, evidence, and replay for March.

Exit criteria:

- the same frozen flows run February and March;
- one client close is repeatable;
- the next client needs only flow data and mappings.

### Phase 6 — Connectors

**Goal:** stop relying on file drops for systems of record.

Tasks:

- QBO transaction search.
- QBO write with read-back and reversal.
- Gusto payroll.
- Bank feeds.
- Avalara/sales tax.
- Google/Microsoft Drive and mail.
- OAuth, keychain storage, scopes, fake-server tests.

Exit criteria:

- a real sandbox QBO close;
- tokens survive restart;
- no write without approval and read-back.

### Phase 7 — Office, audit, and data model

**Goal:** accountant-grade evidence and workpapers.

Tasks:

- workbook templates and cell-level evidence.
- report-pack builder.
- hash-chained journal/connector events.
- auditor export and offline verifier.
- period lock and close calendar.
- entity/period/account/role model.
- multi-client isolation.

Exit criteria:

- an auditor can verify a run offline;
- a number resolves to source, calculation, check, approval, receipt;
- multi-client data isolation is tested.

### Phase 8 — Release

**Goal:** a user can install and use it.

Tasks:

- signed DMG.
- notarization.
- update feed.
- local-model installer.
- first-run flow authoring.
- capability regression suite.
- docs and demo recordings.

Exit criteria:

- clean install on a fresh Mac;
- first flow authored in chat;
- tests, typecheck, build, packaged smoke, and demo all pass.

## 5. Test matrix

| Layer | Required |
|---|---|
| Operations | unit tests for schema, normalization, hashes, failures |
| Flow runner | DAG, cycles, missing refs, drift, failed gate, approval, resume |
| Replay | cache hit, schema drift, input change, no write replay |
| Sidecar | multiple flows through MCP |
| Model | local model selects a flow and produces a draft |
| App | sidebar → workbench → run → approve → resume |
| Packaging | packaged app, first run, isolation, zero unexpected network |
| Audit | ledger chain, tamper detection, manifest verification |

No phase is complete with only unit tests.

## 6. Stop list

Do not:

- add a client-specific tool;
- ship a client-specific flow;
- delete a subsystem before its replacement is proven;
- add another plan or parallel abstraction;
- use raw JSON as the only accountant workflow;
- claim a UI is done without an automated app test;
- call a sidecar test an app e2e;
- generate SQL during a production run.

## 6.1 Merged external-plan requirements

Adopted from the external review:

- no free numbers; bind every output value;
- input contracts and schema/type drift pauses;
- decision tables for fuzzy matches, categories, and human judgment;
- run evidence packs, not only run manifests;
- reviewer identity and signed sign-off;
- local scheduler and local connectors, never Den;
- browser demonstration → flow draft;
- engine independent of the React UI;
- local-model matrix and smaller tool profiles.

Rejected from the external plan:

- treating flows as absent;
- replacing the current engine with a second engine;
- running `data.*` and `table.*` families in parallel;
- shipping client-specific flows;
- moving to DuckDB/Parquet before a real flow needs it.

## 7. Immediate execution order

1. Save this plan and reconcile `AGENTS.md`.
2. Restore recipe code as authoring/replay source.
3. Rename the Elite fixture to a generic scenario.
4. Port recorder/replay into flows.
5. Add `flow.draft` and `flow.validate`.
6. Fix and test the workbench.
7. Run one user-authored revenue flow end to end in the app.
8. Then proceed to the close pack.

The plan is complete only when the first user can describe a process in chat, freeze it, run it, approve it, replay it next month, and verify every number.
