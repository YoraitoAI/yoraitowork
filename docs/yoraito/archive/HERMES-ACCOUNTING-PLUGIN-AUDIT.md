# Hermes Accounting Plugin — Audit and Reuse Plan

| | |
|---|---|
| Source | `~/ConsultantAINew/aether/plugins/accounting_pipeline` |
| Also present | `~/ConsultantAINew/hermes_reference` (base plugins, no accounting plugin) |
| Licence | MIT (Aether repo, Copyright Nous Research) |
| Size | ~5,700 LOC across the plugin and modules |
| Last local commit | 2026-06-16 (Aether repo) |
| Status | Functional prototype, no tests, several accounting operations are semantically wrong |

> **Verdict:** take the **tool contracts, DSL vocabulary, header detection, templates and audit shape**; do **not** trust the accounting SQL as-is. Port the engine into typed TypeScript tools, keep our deterministic bank-rec matcher, and fix the templates with tests.

---

## 1. What is there

### 1.1 The 8 tools

From `plugin.yaml` and `tools/accounting_pipeline.py`:

| Tool | Input | Output | What it actually does |
|---|---|---|---|
| `pipeline_upload` | base64 file, filename, optional `session_id`, `frame_name` | `session_id`, frame profile | Ingest CSV/XLSX/XLS/Parquet/PDF, detect header, normalise columns, write Parquet |
| `pipeline_generate` | `session_id`, natural-language instruction | validated DSL steps | LLM (MiniMax) → Pydantic-validated pipeline plan |
| `pipeline_execute` | `session_id`, `approve_all` or `step_index` | result rows, audit | Execute steps in DuckDB |
| `pipeline_export` | `session_id`, `csv`/`excel` | base64 file | Export result |
| `pipeline_status` | `session_id` | state, steps, result metadata | Session state |
| `pipeline_modify` | `session_id`, `step_index`, feedback | regenerated step | LLM edits one step |
| `pipeline_templates_list` | — | template catalog | 10 built-in templates |
| `pipeline_template_apply` | `session_id`, template, column mappings | resolved steps | Apply a template with placeholder replacement |

### 1.2 The engine and modules

| File | LOC | Role |
|---|---|---|
| `tools/accounting_pipeline.py` | 960 | Tool schemas, handlers, session files, registration |
| `modules/pipeline_engine.py` | 1,203 | Pydantic DSL models + DuckDB execution |
| `modules/pipeline_generator.py` | 1,396 | Data profiling, LLM generation, validation |
| `modules/header_detector.py` | 907 | Multi-engine header-row detection |
| `modules/orchestrator.py` | 693 | Human-approval state machine + SQL preview |
| `modules/ingest.py` | 243 | CSV/XLSX/XLS/Parquet/PDF → Polars Parquet |
| `modules/audit_db.py` | 133 | Per-session SQLite audit |
| `modules/storage.py` | 105 | Session/frame registry |
| `modules/export.py` | 32 | CSV/Excel export |

### 1.3 Data flow

```
upload → header detect → normalise columns → Parquet frame(s)
  → profile (dtypes, nulls, ranges, samples)
  → LLM generates DSL steps → Pydantic + column validation
  → human reviews SQL/preview → execute step(s) in DuckDB
  → audit row per step (input/output rows, columns, timing)
  → export CSV/Excel
```

Sessions live under `$HERMES_HOME/accounting_pipelines/sessions/<id>/`, with `__main__` plus named frames for joins/unions. PDF is supported by `ingest.py` via `pdfplumber`, although the SKILL.md only advertises CSV/Excel.

### 1.4 The templates (10)

`templates.json` contains:

| Template | Steps | Real quality |
|---|---|---|
| `ar_aging` | 5 | **Broken**: `age_bucket` is just a copy of `days_outstanding`; no 0–30/31–60/61–90/90+ logic |
| `ap_aging` | 5 | **Broken** for the same reason |
| `bank_reconciliation` | 5 | **Not a two-file recon**: `match_entries` compares two columns in the same row; assumes pre-joined data; filter compares `flag` to `"match"` while the op outputs `""`/`"DISCREPANCY"` |
| `trial_balance` | 4 | **Broken**: computes `debit_balance - credit_balance`, but the op outputs `total_debit`/`total_credit` |
| `budget_vs_actual` | 5 | Plausible, but assumes join suffixes and column names |
| `pl_by_department` | 5 | Plausible; pivot then `revenue - cogs` assumes those columns survive |
| `period_over_period` | 5 | Plausible; lag over an order column |
| `sales_tax_reconciliation` | 5 | **Broken after aggregation**: references the vendor tax column that is not in the grouped output |
| `three_way_reconciliation` | 6 | **Not a three-way match**: compares same-row sales/bank/GL columns; needs three frames |
| `credit_card_reconciliation` | 5 | **Not a two-file match**: same-row card/expense comparison |

The templates are a useful **vocabulary** and UI scaffold. They are not a correct accounting library.

---

## 2. What is genuinely reusable

### 2.1 Tool contracts

The eight tool schemas are clear and agent-friendly. Map them into our registry:

| Hermes tool | Yoraito tool |
|---|---|
| `pipeline_upload` | `finance.pipeline.upload` |
| `pipeline_generate` | `finance.pipeline.plan` |
| `pipeline_execute` | `finance.pipeline.execute` |
| `pipeline_export` | `finance.pipeline.export` |
| `pipeline_status` | `finance.pipeline.status` |
| `pipeline_modify` | `finance.pipeline.modify` |
| `pipeline_templates_list` | `finance.pipeline.templates.list` |
| `pipeline_template_apply` | `finance.pipeline.templates.plan` |

Each gets a Zod schema, a side-effect label, an MCP descriptor, and an eval — same as `finance.bank_rec.match`.

### 2.2 DSL operation vocabulary

`pipeline_engine.py` defines 36 typed operations. The good ones to port:

**Transform:** `filter_rows`, `select_columns`, `drop_columns`, `rename_columns`, `cast_column`, `compute_column`, `case_when`, `deduplicate`, `fill_null`.
**String:** `string_concat`, `string_transform`, `string_replace`, `string_extract`.
**Math:** `math_operation`.
**Date:** `date_parse`, `date_diff`, `date_truncate`.
**Aggregate/window:** `group_aggregate`, `window_function`, `pivot`, `unpivot`, `sort`, `limit`.
**Relational:** `join`, `union`.
**Accounting-shaped:** `running_balance`, `net_amount`, `apply_rate`, `gross_margin`, `journal_entry`, `trial_balance`, `match_entries`, `flag_discrepancy`.

The last four need rewriting, not porting:

- `journal_entry` concatenates a string description; it does **not** create debit/credit lines.
- `trial_balance` sums but does not assert debits = credits.
- `match_entries` compares columns within one row; it is not a row-to-row matcher.
- `flag_discrepancy` compares a row's amount to a row's expected value; no multi-file population.

### 2.3 Header detection

`header_detector.py` is the strongest asset:

- Multi-signal: pandas, DuckDB, agate, petl, openpyxl.
- `multi_signal_scorer`, weighted votes, preamble handling.
- LLM tie-break only when top candidates are close (currently OpenRouter, not MiniMax).
- CSV, XLSX, XLS entry points.

Port this logic into TypeScript (or wrap as a local tool) and feed it the cases our parser has: preamble rows, blank rows, renamed headers, currency symbols, DMY/MDY.

### 2.4 Audit shape

`audit_db.py` has the right bones:

- `pipeline_runs`: run id, session, instruction, status, start/finish, error.
- `step_audit`: run, step, op, status, input/output row counts, columns added/removed, timing, error.
- `named_outputs`: run, name, row count, columns, captured time.

Map to our run manifest/ledger, then add what it lacks: hash chain, tenant scope, actor, approval, input/output hashes, and receipts.

### 2.5 Human approval orchestration

`orchestrator.py` models:

- `pending → parsing → running → paused → completed/failed`.
- Per-step status: `pending`, `current`, `approved`, `rejected`, `error`.
- SQL preview and step preview before execution.
- Step-by-step approval.

This is exactly the plan/approve/execute shape the trust rail needs — port the state machine, not the SQL builders.

### 2.6 Multi-frame sessions

`__main__` + named frames (`orders`, `payments`, `budget`, …) with join/union support is the right model for finance work. Our tool registry should expose frames explicitly, not hide them in a single table.

---

## 3. What not to reuse

| Issue | Why |
|---|---|
| Accounting SQL for `journal_entry`, `trial_balance`, `match_entries`, `flag_discrepancy` | Semantically wrong for audit-grade accounting |
| The 10 templates as-is | Several produce wrong or empty results |
| MiniMax / OpenRouter dependency | Vendor-specific; we want local or user-selected models |
| LLM-generated DSL with no deterministic replay | A plan must be frozen, versioned, and re-executed |
| SQLite audit | No hash chain, tenant scope, approvals, or receipts |
| Python/pandas/DuckDB runtime in the product | Adds a Python sidecar; use DuckDB WASM or a sandbox, and keep the TS tool layer |
| Plugin import path | `PLAN-accounting-pipeline-plugin-to-builtin.md` documents absolute imports failing on Railway; the lesson is stable relative/package imports |
| No tests | The plugin has no test suite; our port must ship with unit, fixture, and e2e tests |
| Session files as the only state | No multi-tenant isolation, no concurrent run control, no durable queue |

---

## 4. How to integrate

### Phase 1 — expose the vocabulary (1 week)

- Add `finance.pipeline.templates.list` and `finance.pipeline.templates.plan` tools.
- Copy the template catalog as **reference JSON**, not executable truth.
- Correct the obvious template bugs before exposing them; add template tests.
- Add header-detection cases to our fixture generator.

### Phase 2 — deterministic executor (2 weeks)

- Port the DSL schema to Zod/TypeScript.
- Execute core ops on a typed table abstraction (DuckDB WASM or a sandboxed SQL engine).
- Validate every step: column existence, types, row-count deltas, balance rules.
- Freeze plans with a hash; replay from input hashes.

### Phase 3 — accounting ops, rewritten (2 weeks)

- `journal_entry`: produce debit/credit lines, balance check, period, dimensions.
- `trial_balance`: assert debit total = credit total; return exceptions.
- `match_entries`: take two frames, one-to-one matching, receipts (reuse our `finance.bank_rec.match`).
- `flag_discrepancy`: population-aware, materiality, evidence.
- Port `running_balance`, `net_amount`, `apply_rate`, `gross_margin` with tests.

### Phase 4 — ingest and export

- PDF/CSV/XLSX ingestion; header detection; frame registry.
- CSV/Excel export with a receipt and evidence links.

---

## 5. Mapping to our tools

| Capability | Hermes source | Yoraito target | Status |
|---|---|---|---|
| File upload + header detect | `pipeline_upload`, `header_detector.py` | `finance.pipeline.upload` | Port algorithm |
| NL → plan | `pipeline_generate` | `finance.pipeline.plan` | Port contract; add freeze/replay |
| Execute DSL | `pipeline_engine.py` | `finance.pipeline.execute` | Rewrite + validate |
| Export | `pipeline_export` | `finance.pipeline.export` | Port |
| Status | `pipeline_status` | `finance.pipeline.status` | Port |
| Modify | `pipeline_modify` | `finance.pipeline.modify` | Port as new version |
| Templates | `templates.json` | `finance.pipeline.templates.*` | Fix + test |
| Audit | `audit_db.py` | `packages/ledger` run manifest | Extend with hash chain |
| Approval | `orchestrator.py` | `packages/approvals` | Port state machine |

### Immediate candidates for our existing slices

- Use `header_detector` cases for Slice 3 parser fixtures (preamble rows, renamed headers, DMY/MDY).
- Use `step_audit` fields as the schema for bank-rec run logs.
- Use `orchestrator` statuses for the recipe plan/approve/execute UI.
- Do **not** replace our deterministic bank matcher with the template.

---

## 6. Licence and provenance

- Aether is MIT (`~/ConsultantAINew/aether/LICENSE`, Copyright Nous Research).
- The accounting plugin is in that repo; retain the MIT notice and record the source path/commit in any port.
- Templates and tool schemas are data/contracts; still record provenance.
- If code is copied, add a `NOTICE`/header with the Aether repo URL and commit.
- No customer data is present in the plugin; fixtures are derived from synthetic files.

---

## 7. Recommendation

Use this plugin as the **pipeline vocabulary and ingestion blueprint**, not as the accounting engine.

1. Port `header_detector` and the DSL schemas first.
2. Build the deterministic executor and validators.
3. Rewrite the accounting operations and templates with tests.
4. Wire them into `financeTools` with MCP descriptors.
5. Keep our bank-rec matcher as the reference implementation for matching.

That gives the LLM a broad set of modular finance tools without inheriting the plugin's incorrect accounting semantics.
