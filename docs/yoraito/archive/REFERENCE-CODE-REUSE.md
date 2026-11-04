# Reference code reuse — what we used, what we did not, and why

| | |
|---|---|
| Assumption | OpenWork is MIT upstream. FinAdvantage, Aether/Hermes plugins, and the other named repositories are yours. |
| Rule | Reuse where it is correct, typed, tested, and licensed. Do not copy code that conflicts with the trust rail. |
| Date | 2026-10-31 |

## Short answer

The first pass wrote clean TypeScript because the reference code is Python, coupled to other runtimes, and in places accounting-incorrect. That was the right call for the first deterministic tools, but it was too conservative. A second audit found real reusable material — and one **critical bug in our port**.

## What the second audit found

### QuickBooks

Reference: `ConsultantAINew/aether/plugins/integrations/tools/quickbooks.py`

- **Critical:** the token URL is missing `/tokens/`. The correct Intuit endpoint is `/oauth2/v1/tokens/bearer`. Our TypeScript port copied the same bad path, and the fake test fixture encoded it. **Fixed in this pass**, with a test that asserts the default URL.
- Our port already improves on the reference: env-only credentials, access-token cache, UUID `Request-Id`, typed errors.
- Still missing: `minorversion`, 429/5xx retry with `Retry-After`, `STARTPOSITION` paging, `Purchase` vs `Bill` correctness, rotated refresh-token persistence, multi-realm, entity reads (Customer/Vendor/Account/Item/JournalEntry/Payment/CreditMemo/Attachable/CDC), and write tools.
- The reference has **no** approval/receipt/write-safety. Do not copy its write handlers.

### Analysis tools

Reference: `ConsultantAINew/aether/plugins/consulting/tools/financial_analysis.py`

- The formulas are essentially the same. Our TypeScript version already fixes the reference’s dangerous `1` defaults and adds a WACC guard.
- Useful deltas to port later: CAGR, forecast periods, multi-series trend, concentration normalization.
- Do not copy the reference’s hand-tuned QoE score or arbitrary working-capital targets as if they were accounting standards. Keep them labelled heuristics.

### Documents / projects / evidence

Reference: `consulting/tools/document_processor.py`, `project_tools.py`, `storage.py`, `duckdb_client.py`.

- **Do not port** `duckdb_client.query_data` (arbitrary SQL), `storage.watch_root_uploads` (deletes `/root` files), or `slide_generation` (XSS-prone string HTML).
- **Port concepts, not code:** `decision_save` (`status`, `supersedes_id`, `layer`, `raw_transcript`) and phase outputs into the evidence/approval model.
- Excel extraction must preserve formulas and cell addresses. The reference uses `data_only=True`, which destroys the audit trail. We keep our own cell-level approach.

### Recipes / replay

Reference: `FinAdvantage/finadvantage-ai-platform` agent-runner solved-plan path and SQL cache.

Used as **semantics**, not copied:

- frozen plan signature and pinning
- approval before replay
- strict schema drift (added/removed/renamed columns)
- cached result replay, then plan replay with new data
- never overwrite a pinned/frozen recipe on a miss
- run manifest and output hashes
- relative invariants, not month-specific absolute assertions

Implemented in TypeScript over `financeTools`:

- `apps/app/src/finance/recipes/`
- `runRecipe` with `cached` / `plan` modes
- `freezeRecipe` content hash
- shape-drift pause
- missing-input pause
- per-step receipts, input/output hashes, stable run hash
- `MemoryRecipeCache`; storage adapter comes next
- tests: plan → cached replay → new data plan → drift pause → frozen mismatch → missing input

Not ported: Python sandbox/code execution, Redis/Postgres storage, SQL parsing, E2B kernels, Prisma models, FastAPI auth.

### Hermes ecosystem / online plugins

Use the same rule:

- **Use:** MIT/Apache plugins for skills, connectors, document tools, Google Workspace, email, browser helpers, evaluation.
- **Do not bundle blindly:** plugins that run arbitrary SQL, delete files, scrape and invent numbers, auto-merge code, or hide LLM estimates as facts.
- Each bundled plugin needs a pin, licence/notice, capability review, and a regression test. Vendor them under `packages/` or install as extensions; do not copy into `ee/`.

## Why we did not copy everything on day one

1. **Runtime mismatch:** Python tools with Hermes context, SQLite, Polars, and sandbox kernels do not drop into an OpenWork/TypeScript agent.
2. **Trust rail:** the reference code often returns plausible numbers from an LLM or unguarded SQL. Yoraito requires deterministic tools, receipts, and approvals.
3. **Security:** path traversal, arbitrary SQL, destructive file watchers, secrets, and client data in reference repos.
4. **Licence/provenance:** MIT is compatible, but notices must travel. No per-file headers or NOTICE in the reference.
5. **Correctness:** the audit found formula defects and a live-auth bug. Copying would have copied the bugs.

## What we will port next

| Priority | Item | Source | Why |
|---|---|---|---|
| P0 | Token URL fix | Aether QB | **Done** |
| P0 | Token rotation persistence + retry/minorversion | Aether QB | Live reliability |
| P1 | QuickBooks paging + entity reads | Aether QB | Full ledger and close |
| P1 | Excel/PDF provenance extraction | Aether docs | Audit evidence |
| P1 | Trend CAGR/forecast + concentration normalization | Aether analysis | FP&A depth |
| P1 | Decision/approval schema | Aether project tools | Evidence model |
| P1 | Recipe storage adapter + approval gate | FinAdvantage | Persistent recipes |
| P2 | Rules-based document extraction, board pack export | Aether | Domain packs |
| P2 | Curated Hermes/OpenWork plugins | ecosystem | Bundled capability |

## Ownership and notices

You confirmed the non-OpenWork repositories are yours. Even so:

- OpenWork stays MIT with its notices; `ee/` code is not copied.
- Aether is MIT; if substantial code is ported, include the MIT notice and a provenance note (repo + commit).
- FinAdvantage ported semantics should carry a reference note even where the TypeScript is new.
- External data sources need attribution/licence fields (World Bank CC BY 4.0, IMF, FRED, UN Comtrade, GDELT).
