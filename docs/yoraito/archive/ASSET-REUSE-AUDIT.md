# Asset Reuse Audit — FinAdvantage, Yoraito, OpenWork

| | |
|---|---|
| Purpose | Reference inventory of the FinAdvantage/Yoraito quarries; **OpenWork is the product base** |
| Local assets inspected | `~/Downloads/supa-manager-pro (1)` (Yoraito), `~/Finadvantage/finadvantage-ai-platform`, `./openwork` |
| Date | 2026-10-30 |
| Companion | `YORAITO-MARKET-INTELLIGENCE.md`, `OPENWORK-AGENT-NATIVE-ACCOUNTING.md`, `OPENWORK-CODEBASE.md` |

> **CORRECTION (2026-10-30, later):** this audit was written before the base decision. **OpenWork is the product base.** This document is now **reference/quarry only**; it is not a recommendation to fork Yoraito or merge codebases. It also contains claims drawn from those repos' **stale docs**, which the code has moved past. Code-verified retractions and the OpenWork-native plan are in **`OPENWORK-AGENT-NATIVE-ACCOUNTING.md`**. Read that first; use this only for the inventory and the defects that are still true in code.

> **Original headline (superseded):** this is not a greenfield build. Roughly **60–70% of the product already exists** across Yoraito and FinAdvantage. The job is consolidation and hardening, not invention. The strongest spine is **Yoraito**; FinAdvantage is the **domain/agent/connector quarry**; OpenWork is the **agent runtime, browser and sandbox**.

---

## 0. Verdict in one page

| Question | Answer |
|---|---|
| What is the product base? | **OpenWork** — agent runtime, chat, files, browser, sandbox, MCP, skills, evals. Yoraito is not the base. |
| What is FinAdvantage for? | **Reference mechanics and domain assets**: SQL replay, frozen plans, checkpoints, ancestor approvals, output gates, audit logs, close certification/audit package, provider adapters, test fixtures. Reimplement/port selectively. |
| What is OpenWork for? | **Product base**: agent runtime, chat, files, browser/computer-use, sandbox, MCP, skills, eval/world harness. MIT core only. |
| Do we merge the codebases? | **No.** Build on OpenWork; keep product code in a thin layer; port FinAdvantage mechanics and selected domain ideas as reference. |
| What is the real work? | (1) Build the flow/replay/ledger trust rail on OpenWork; (2) port the repeatability mechanics code-verified in FinAdvantage; (3) unify action/skill/connector contracts; (4) sanitize data and prove provenance; (5) then add finance packs. |
| Revised time to pilot | **14–19 weeks** to a credible pilot on OpenWork; the trust rail is new, the accounting mechanics are referenced. |
| Biggest commercial correction | Do **not** lead with “AI executes the close with an audit trail” — many vendors say it. Lead with **independently verifiable evidence + ERP neutrality + the whole finance job**. Price per client/entity, never per seat. |

---

## 1. Asset scorecard

Ratings: 1 = prototype, 5 = production-grade and directly reusable.

| Asset | Maturity | Reuse | Verdict |
|---|---|---|---|
| Yoraito Postgres schema + RLS + RPC controls | 5 | 5 | **Reference; reimplement on OpenWork** |
| Yoraito audit rail (hash chain, anchors, body hash, export) | 5 | 5 | **Port the mechanics; reimplement on OpenWork** |
| Yoraito action registry + approval binding | 5 | 5 | **Port the mechanics; reimplement on OpenWork** |
| Yoraito close / tasks / templates / schedule | 4 | 5 | **Reference; port ideas** |
| Yoraito TB import + approval + COA mapping | 4 | 5 | **Reference; port ideas** |
| Yoraito reconciliation + coverage + certification | 4 | 5 | **Reference; port ideas** |
| Yoraito journals + write-back rail (propose→approve→begin→read-back) | 5 | 5 | **Port the write-back rail mechanics** |
| Yoraito consolidation + FX + eliminations + NCI | 4 | 5 | **Reference; port ideas** |
| Yoraito assurance controls + bank feeds | 4 | 4 | **Reference; port ideas** |
| Yoraito lake (bronze/silver/gold, Parquet, Merkle, object lock) | 4 | 4 | **Reference; simplify on OpenWork if adopted** |
| Yoraito AI layer (SQL-first, model routes, ai_* views, provenance gaps) | 4 | 5 | **Reference; port ideas** |
| Yoraito UI (TanStack Start, close cockpit/workspace) | 4 | 2 | **Reference only; OpenWork is the shell** |
| FinAdvantage close services (certification, audit package, PBC, fixed assets) | 4 | 4 | **Port selectively** |
| FinAdvantage agent skills/tools/pipelines | 3 | 3 | **Harvest, don’t inherit runtime** |
| FinAdvantage integration hub/proxy | 3 | 3 | **Harvest providers and patterns** |
| FinAdvantage frontend | 3 | 2 | **Reference only** |
| FinAdvantage test fixtures / answer keys | 4 | 4 | **Sanitize, then use** |
| OpenWork agent runtime + MCP + sandbox + browser | 4 | 4 | **Use for the agent plane** |

---

## 2. Yoraito — the spine

**Where:** `~/Downloads/supa-manager-pro (1)` (also copied under `~/Finadvantage/finadvantage-ai-platform/supa-manager-pro`). Remotes include `kingkong9128/yoraito` (origin), `neerajkumarsys/yoraito`, `VyomKulsh2611/yoraito`; latest commit 2026-10-29. Treat the Downloads copy as canonical and freeze it.

**Stack:** TanStack Start + React, PostgreSQL 16, RLS, security-definer RPCs, Supabase runtime (PostgREST/Auth/Storage/pg_cron) being removed, Parquet/Iceberg-style lake, OpenAI-compatible model gateway.

**Scale:** 204 migration files, ~190 tables, 282 SQL functions, and 67 SQL test files (63 suites per the Oct 27 audit); that audit reports the full chain applies to clean Postgres 16 and all suites pass.

### 2.1 What is actually built

| Domain | Tables / functions | Notes |
|---|---|---|
| **Tenancy & access** | `organizations`, `organization_memberships`, `organization_relationships`, `entity_access`, `permissions`, `role_permissions`, `user_permissions`, `has_org_permission`, `has_entity_permission`, `has_client_permission` | Firm→client via relationships; entity scope; permissions are data; RLS is the boundary |
| **Entities** | `legal_entities`, `entity_groups`, `entity_hierarchies`, `client_entity_assignments`, `client_organizations` | Hierarchy loop-checked; org→group→entity |
| **Close** | `close_templates`, `close_template_versions`, `close_template_tasks`, `close_periods`, `close_period_entities`, `close_period_tasks`, `close_period_task_dependencies`, `close_schedules`, `close_settings`, `close_settings_history`, `close_holidays`, `close_assignment_policies`, `close_period_events`, `govern_close_period`, `generate_scheduled_close`, `transition_task`, `assign_task` | Period lifecycle `open → in_progress → completed → locked`; four-eyes; schedule generation; holiday-aware due dates |
| **Tasks** | `task_comments`, `task_attachments`, `task_history`, `task_presence`, `close_period_task_*`, `task_assignment_problem`, `can_view_task`, `can_see_task_row` | Four-eyes keys on `worked_on_task`; no UPDATE grant; trigger-written history; review/approve/waive |
| **Trial balance** | `tb_sources`, `tb_datasets`, `tb_values`, `tb_accounts`, `import_gl_entries`, `approve_tb_dataset`, `import_tb_dataset`, `dedupe_tb_month_balances` | Versioned; pending until approval; supersede whole-file imports; entity-scoped |
| **COA / mapping** | `charts_of_accounts`, `account_classes`, `account_groups`, `accounts`, `source_accounts`, `account_mappings`, `account_mapping_history`, `coa-suggest.ts` | **Already client-native**: source accounts → effective-dated approved mappings; no canonical migration. This validates your instinct. |
| **Reconciliation** | `reconciliations`, `reconciling_items`, `reconciliation_coverage`, `reconciliation_history`, `open_reconciliation`, `add_reconciling_item`, `age_reconciling_items`, `clear_reconciling_item`, `assert_reconciliation_account` | Coverage every BS line; owner/rec/reason; ageing; certification |
| **Journals** | `journal_entries`, `journal_lines`, `journal_writebacks`, `journal_tb_checks`, `create_manual_journal`, `post_journal`, `approve_journal`, `reject_journal`, `assert_journal_balanced`, `assert_posted_journal_immutable` | Maker/checker; posted journal immutable; TB reflection check |
| **Write-back** | `propose_journal_writeback`, `approve_journal_writeback`, `begin_journal_writeback`, `finish_journal_writeback`, `resolve_journal_writeback`, `recover_stale_journal_writebacks` | **This is the rail you described**: propose → second-person approve → begin (15-min lease) → provider write → read-back → compare; only a match becomes `written`; mismatch/unknown → `needs_reconciliation`; resolver cannot be proposer/approver/executor |
| **Consolidation** | `consolidation_eliminations`, `fx_translate`, `group_section_totals`, `consolidated_sections`, `assert_consolidation_access`, `approve_elimination`, `save_elimination` | Current-rate method; closing/average/historical; CTA; intercompany pairing; NCI; missing rate fails by name |
| **Audit rail** | `audit_events`, `audit_anchors`, `audit_chains`, `outbox_events`, `emit_audit_event`, `assert_audit_intact`, `audit_chain_status`, `record_audit_export` | Hash-chained; body hash recomputed (detects in-place UPDATE); append-only triggers; Merkle anchors; export refuses broken chain |
| **AI / actions** | `action_definitions`, `action_approved`, `action_permitted`, `ai_action_approvals`, `agent_runs`, `agent_run_steps`, `agent_compensations`, `ai_audit_events`, `ai_provenance_gaps`, `org_ai_settings`, `org_ai_model_routes`, `org_ai_user_access`, `ai_usage_events`, `decide_action_approval` | **Two-axis registry** (`observe/propose/apply_internal/apply_external/configure/escalate` × `read_only/compensable/irreversible`), default `propose`, approval binds the exact action, not a sentence |
| **AI views** | `ai_journals`, `ai_balances`, `ai_bank_transactions`, `ai_invoices`, `ai_imported_gl`, `ai_dimensions`, `ai_kpis`, `ai_anomalies`, `ai_control_results`, `ai_documents`, `ai_knowledge_sources` | SQL-first reads through allow-listed views; no model-authored SQL |
| **Assurance** | `anomaly_findings`, `control_runs`, `control_results`, `control_evidence`, `assurance_settings` | Deterministic rules with stable fingerprints; accept/dismiss; evidence retained |
| **Bank feeds** | `bank_feed_accounts`, `bank_feed_matches`, `bank_feed_exceptions`, `bank_feed_snapshots`, `bank-feeds.server.ts`, `pull-worker.server.ts` | Daily Plaid/TrueLayer pulls; auto-match; ageing exceptions |
| **ERP data** | `erp_accounts`, `erp_journals`, `erp_journal_lines`, `erp_invoices`, `erp_payments`, `erp_bank_transactions`, `erp_pay_runs`, `erp_payroll_liabilities`, `erp_tax_transactions`, `erp_documents`, `erp_files`, `erp_exceptions`, `erp_sync_state` | Canonical projections from QBO/Xero/Zoho/etc. |
| **Imports** | `import_sources`, `import_file_runs`, `import_file_items`, `import_gl_entries`, `import_source_cursors`, `import_source_dimensions`, `file-sync.server.ts`, `import-mapping.ts` | OneDrive/SharePoint, Drive, S3, SFTP; hash dedupe; watched folders; mapping |
| **Lake** | `src/server/lake/*` (`parquet`, `merkle`, `object-lock`, `seal-rule`, `cold-rail`) | Bronze/silver/gold; content-addressed; immutable; Postgres is the working set, lake is the historian |
| **Notifications** | `notification_outbox`, `notification_templates`, `notification_preferences` | Transactional outbox, dedupe, retries, SMTP/webhook |
| **Enterprise** | `organization_sso_connections`, `organization_sso_domains`, `organization_scim_groups`, `organization_enterprise_settings`, `storage_locations`, `storage_governance_events` | OIDC/SCIM; residency policy; audit export |

### 2.2 Connectors in Yoraito

Live/implemented coverage per the roadmap and code:

- **Ledgers:** QuickBooks Online, Xero, Zoho Books (live per roadmap); NetSuite, Sage Intacct, Dynamics/Business Central via adapters/write-back (built, live certification pending).
- **Bank feeds:** Plaid, TrueLayer.
- **Spend/AP/tax/payroll:** Ramp, BILL, Stripe, TaxJar, Avalara, Gusto (adapters/snapshots; live certification pending).
- **Files:** Microsoft 365 (app-only SharePoint + personal OneDrive), Google Drive, S3, SFTP; watched folders.
- **Custom:** `custom_sources` (webhook or read-only Postgres SELECT with SSRF guard, row/byte caps).

### 2.3 The production plan already written

`docs/PRODUCTION_PLAN.md` (v3.4, 2026-10-15) is effectively the architecture you asked for:

- (Reference only) Keep Postgres, leave Supabase (replace Auth/PostgREST/Storage/pg_cron, keep RLS). This is not the base decision; OpenWork is.
- Audit rail (hash chain + Merkle anchors + numeric provenance).
- Database vs lake split with a five-question test.
- SQL-first agents (“no hallucination by construction”).
- Action registry and autonomy levels.
- Vertical slices 0–8, with forward roadmap to 27.
- Commercial launch, pricing, demo calendar.

`docs/research/MARKET_LANDSCAPE.md` and `ACCOUNTING_LIFECYCLE.md` are the market/domain references. `docs/slice-0-data-model.md` is the schema build spec.

**Read these before writing any code.**

---

## 3. FinAdvantage platform — the quarry

**Where:** `~/Finadvantage/finadvantage-ai-platform` (9.8 GB; active working tree, latest commit 2026-10-30; many untracked files).

**Scale (per the 2026-09-26 review, plus local working tree):**

| Layer | Scale |
|---|---|
| Backend (Express/TS) | 61 route files, 461 endpoints, 109 services |
| Prisma | 113 models on `origin/main` at review; **221 models in this local working tree** (reconcile before extracting) |
| Agents (Python/FastAPI) | 125 tools, ~353 skills, 8,906-line generation service, 6,512-line executor |
| Agent runner | 3,983-line loop, 8 actions, E2B/Docker sandbox |
| Frontend (Next 16/React 19) | ~120 pages + ~90 preview pages |
| Tests | agents ~5,650 · backend ~1,477 · agent-runner 1,594 |

### 3.1 High-value domain assets

| Area | Files / services | Why take it |
|---|---|---|
| Close orchestration | `closeRunOrchestrator.ts`, `closeLifecycle`, `closeRun*`, `closeContinuity`, `closeDependency*`, `closeCriticalPath` | Real multi-stage close state machine and dependency gating |
| Tasks & evidence | `closeTaskManagement`, `closeTaskEvidenceService`, `closeTaskCertification`, `closeTaskSignoff`, `closeReviewNote*`, `taskInputBinding` | Task input slots, evidence links, certification, review notes |
| Audit package | `closeAuditPackageService`, `closeAuditPackageZipService`, `auditPackageService`, `auditChainService`, `multiChainAuditService` | Binder/ZIP generation; chain verification |
| Cert / decert | `closeCertificationPolicy`, `closeDecertificationService`, `closeBsSignoff`, `closeFinalVerificationService` | Balance-sheet sign-off, decertification on change |
| TB & COA | `chartOfAccountsImport*`, `accountMappingResolver/Suggest/Service`, `accountMappingVersion`, `trialBalance*` | Mapping suggestions, versions, import validation |
| Reconciliation | `bankStatementService`, `bankLedgerMatchPure`, `closeRecon*`, `closeReconRule*`, `closeMatchRule` | Matching rules, runs, open items, exceptions |
| Journals | `journalEntries`, `journalEntryTemplates`, `journalEntryEvidence`, `internalJournalEntryPosting`, `closeJournalGuards`, `closeJournalMirror`, `closeJournalLink*` | Evidence-bound JEs, posting guards |
| FX & consolidation | `consolidation*`, `eliminations*`, `intercompany*`, `fxTranslation*`, `fxRemeasurement*` | Multi-currency, translation/remeasurement, eliminations |
| Flux/MIS | `closeFluxService`, `closeFinancialsService`, `closeMis*`, `closeInsights*`, `kpiSnapshots` | Variance analysis, statements, insights |
| Fixed assets | `closeFixedAssets*` | Depreciation schedules and roll-forward |
| PBC / auditor | `PbcRequest`, `AuditEvidenceItem`, `auditorPortal`, `auditorInvites`, `legalHolds` | Auditor portal and evidence requests |
| Permissions | `accessRolesMatrix`, `accessOverviewService`, `approvalSeparation`, `approvalRoleService` | Role matrix, separation of duties |
| AI governance | `aiGovernance`, `aiAuditService`, `aiBudget*`, `aiUsageEvent`, `aiModelCatalog`, `aiGateway` | Budgets, model catalog, AI audit |
| Agent studio | `agentStudio`, `agentFlows*`, `agentSchedules`, `agentFeedbackPatterns` | Agent flow builder, schedules, feedback |
| Pipeline generation | 7-pass `llm_pipeline_service`, tools/skills, SQL repair, DuckDB/pandas execution | Reusable skill/tool definitions and generation patterns |

### 3.2 Integration assets

- **Hub** (`services/finadvantage-integration-hub`): per-org QuickBooks MCP subprocess; REST wrappers for Xero, Zoho, NetSuite, Bill.com.
- **Proxy** (`services/integration-proxy`): OAuth start/callback, encrypted token storage, per-provider adapters for QuickBooks, Xero, Zoho, NetSuite, Bill.com, Stripe, Ramp, Gusto, Plaid, Google Drive, OneDrive.
- **Sage:** via Apideck, read-only (per 2026-10-23 runbook); native adapter was planned, not built.
- **Tally:** not implemented (only mentions).
- **Write safety:** content-hash idempotency, write gate requiring `INTEGRATION_WRITES_ENABLED` + human review, dry-run envelope.
- **Provider MCP wrappers** (`agents/src/mcp_external/*`): 12 wrappers including GDrive/OneDrive, Plaid, Stripe, Ramp, Gusto, Bill.com.

### 3.3 Test and fixture assets

| Fixture | Contents | Use |
|---|---|---|
| `test-data-quickbooks/` | CSV customers/suppliers/products/invoices/bills/bank + `ANSWER_KEY.md` + `README.md` | Golden AR/AP/bank dataset; **synthetic, safe** |
| `Testfiles_BRS/` | Monthly HDFC bank statements + Tally files + real TBs | Real bank rec corpus — **client data risk; sanitize or obtain consent** |
| `close-test-files/` | `EXPECTED_ANSWERS.md`, generators | Close golden outputs |
| `live_test_fixtures/` | Live-run fixtures | Live eval |
| `Testfiles_Synthetic/` | Synthetic test files | Preferred for open-source evals |

### 3.4 What not to inherit

These are documented defects, not opinions:

1. **Two execution engines with no shared gates** — pipeline executor (LangGraph, DuckDB, 19 gates) vs agent-runner (Python microVM, 7 fail flags, no checkpointer, no `matchProvenance`). Do not bring both.
2. **Monolith generator** — 8,906-line `llm_pipeline_service` with seven passes and incident history in comments; 6,512-line executor; 3,983-line loop.
3. **Tenancy debt** — nullable `client_id` on `IntegrationConnection` still permits legacy org-wide connections (`backend/prisma/schema.prisma:1537`). The old multi-realm token-refresh overwrite is **not asserted**; verify current `token-service` code before relying on either claim.
4. ~~**Integration audit gap** — pipeline calls write no persisted request/response; only ephemeral logs.~~ **RETRACTED (doc-derived):** `agents/src/services/integration_call_log.py` now writes one row per call at the `IntegrationExecutor` chokepoint (hash + truncated redacted body).
5. ~~**`integrationCall` has no dispatch** — validated at generation, falls through to the generic MCP path.~~ **RETRACTED (doc-derived):** dispatched in `agents/src/pipeline/executor/job_main.py` through the write gate and content-hash idempotency.
6. ~~**Write read-back never invoked** — `erp_write_with_retry` has no call site.~~ **RETRACTED (doc-derived):** invoked for `integrationPost` in `job_main.py`; batch results/failures are surfaced.
7. ~~**NetSuite truncation** — default 1,000 rows, no cursor/`hasMore`.~~ **RETRACTED (doc-derived):** the hub provider now pages with `hasMore`/offset and warns on implicit caps.
8. ~~**Partial multi-record writes invisible** — one opaque blob to the hub; per-record failures not parsed.~~ **RETRACTED (doc-derived):** `job_main.py` surfaces batch `results` and `failures` for `erp_write_with_retry`.
9. **Event-loop blocking** — pandas/openpyxl parsing inside async routes caused 60 s timeouts.
10. ~~**Prompt/response persistence gap** — full LLM prompts not persisted for audit.~~ **RETRACTED (doc-derived):** `agents/src/services/model_prompt_log.py` records prompt hash + redacted text; `PipelineExecutionEvent` is hash-chained. Verify coverage per model call.
11. ~~**Local main behind origin** (114 commits at review).~~ **RETRACTED:** the working tree is active (2026-10-30); treat it as a live quarry, not a stale snapshot.
12. **PII** — `storage/` (28 MB), `data/` (435 MB), real HDFC statements, `.env*` across backend/agents/tests.

---

## 4. OpenWork — the agent plane

Use the MIT side only. Relevant packages (see `OPENWORK-CODEBASE.md` for detail):

| Need | Asset |
|---|---|
| Agent runtime (exploratory, local tools) | `apps/server` + OpenCode v1/v2 sidecars |
| Headless batch agent | `ee/apps/headless-runner` **pattern** (EE licence — reimplement or license) |
| Typed tool/MCP client | `packages/enterprise-mcp-client`, MCP SDK |
| Confined code execution | `packages/codemode` |
| Browser + computer | `packages/computer-use`, `packages/browser-tabs` |
| Isolated compute | `packages/sandbox*` |
| Receipts/idempotency patterns | `packages/remote-sessions` |
| Skills/extension manifests | `apps/app/src/app/extensions.ts`, `SKILL.md` |
| Evals/worlds | `evals/`, `worlds/`, `packages/world` |
| Spreadsheets/docs/calendar/automations | `packages/workbook`, `documents`, `calendar`, `automations` |
| Power-user bridge | `packages/opencode-plugin`, `openwork-ui-mcp` |

Do not copy `ee/` code without a subscription/OEM agreement; do not ship OpenWork branding.

---

## 5. Take / extract / leave matrix

| Capability | Take from | Action | Leave behind |
|---|---|---|---|
| Accounting spine | Yoraito | Port control ideas; do not adopt schema | Supabase runtime |
| Audit rail | Yoraito | Port chain/anchor ideas; add integration-call audit | Adopting Yoraito code |
| Action registry / approvals | Yoraito | Port two-axis/approval ideas; extend to all tools | FinAdvantage prompt-led gating |
| Close / tasks / templates | Yoraito | Port domain rules into OpenWork skills | FinAdvantage’s `closeRun*` duplication |
| TB / COA / mapping | Yoraito | Port client-native mapping ideas; add **roles**, not canonical COA | FinAdvantage’s 221-model mapping stack |
| Reconciliation | Yoraito | Port match-rule ideas into OpenWork skills | Duplicate matchers |
| Journals / write-back | Yoraito | Port write-back rail; use provider adapters | FinAdvantage’s two write paths |
| Consolidation / FX | Yoraito | Port logic into skills; add fixed-asset/intercompany depth | Duplicate FX engines |
| Assurance | Yoraito | Port control ideas | FinAdvantage’s separate control stack |
| Close cockpit UI | Yoraito | Reference only; use OpenWork shell + Yoraito tokens | FinAdvantage Next frontend |
| Agent skills/tools | FinAdvantage | Harvest definitions; re-host on one runtime | 8.9k-line generator, dual executors |
| Integrations | Yoraito + FinAdvantage adapters | Yoraito live path + FinAdvantage provider breadth | Hub/proxy duplication |
| Golden data | FinAdvantage | Sanitize; convert to Yoraito fixtures | Raw client files |
| Browser / portals | OpenWork | Use computer-use/browser-tabs | Nothing |
| Evals | OpenWork + FinAdvantage | Combine; assertions on numbers | Mock-only suites |

---

## 6. Defects to close before reuse

### 6.1 Yoraito (verify remediation, do not assume)

| ID | Defect | Action |
|---|---|---|
| MC-001 (P0) | Cross-tenant lake write in `importStatementLines`; `void allowed`; index write on owner connection | Fix + test as `authenticated`; tenant-scoped preflight |
| MC-002 | Period completion bypasses `govern_close_period` | Remove direct `setClosePeriodStatus` path |
| MC-003/4 | Reconciliation direct writes / `age_reconciling_items` grant mismatch | Route through RPCs; grant correctly |
| MC-005/6 | Evidence enum mismatch; evidence mutable; weak binding | One taxonomy; immutable; SHA-256 + size bound; no delete during review |
| MC-007 | Lake bytes written before index etag check | Preflight digest before `put` |
| MC-008 | Scheduler TB retry if Postgres commit lands without silver | Implement retry |
| MC-012 | Proposer can review own journal | Enforce distinct reviewer |
| MC-013 | Group listing missing permissions | Require `financial_close` + `close.prepare` |
| — | `src/lib/tasks.tsx` casts DB client to `any` | Remove cast; regenerate types |
| — | Supabase runtime coupling | Replace Auth/PostgREST/Storage/pg_cron; keep Postgres + RLS |

The Oct 27 audit claims all fourteen findings have remediation; **re-run the full chain and suites yourself**.

### 6.2 FinAdvantage

Do not port the architecture. If a service is extracted, port it behind Yoraito’s RPC/audit rail and add the missing controls:

- Persist integration request/response hashes (not secrets) for every call.
- Enforce one write path with content-hash idempotency + read-back.
- Replace nullable `client_id` tenancy with Yoraito’s org/entity model.
- Remove the second execution engine; keep one.
- Add prompt/model/version persistence to the run manifest.
- Fix NetSuite pagination before using it as a data source.

### 6.3 Cross-cutting

- **No model arithmetic.** Numbers come from deterministic SQL/functions; the agent chooses the query, not the result.
- **Approval binds the action**, not a summary. Yoraito already does this; enforce for every tool.
- **Agent attribution.** QuickBooks records the human who connected the app as the author of API writes. Your rail must record model, version, prompt hash, approver, and receipt; that is a selling point.
- **Evidence immutability.** Content-addressed, append-only, no delete after review, hash in the audit event.
- **Replay.** A run manifest must let you re-execute in a sandbox and compare.

---

## 7. Target architecture

Three planes, one product:

```
┌─────────────────────────────────────────────────────────────────────┐
│ UI: OpenWork shell + Yoraito design tokens                          │
│ dashboard · tasks · calendar · journals · recon · coverage ·        │
│ consolidation · assurance · MIS/TB/COA/GL · budgets · KPIs ·       │
│ settings · imports · AI studio · auditor portal                     │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────┐
│ Control plane: Postgres 16 + RLS + security-definer RPCs            │
│ org/entity/period · permissions · close · TB · recon · journals ·   │
│ consolidation · assurance · notifications · storage · audit rail    │
│ (hash chain + anchors + numeric provenance + outbox)                │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────┐
│ Action plane                                                         │
│ action registry (kind × blast radius) · approvals bound to action ·  │
│ write-back rail (propose→approve→begin→read-back) · connector SDK · │
│ idempotency keys · receipts · reversal · compensation                │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────┐
│ Agent plane                                                          │
│ SQL-first ledger agent (no model math) · task agents · skills ·      │
│ MCP tools · OpenWork/OpenCode for exploratory + browser + sandbox ·  │
│ model gateway (OpenAI-compatible, customer VPC capable)              │
└─────────────────────────────────────────────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────────────┐
│ Data plane: lake (bronze/silver/gold, Parquet, Merkle, object lock) │
│ raw imports · ERP snapshots · bank feeds · documents · 7-year truth │
└─────────────────────────────────────────────────────────────────────┘
```

**Interfaces to define before code moves:**

```ts
// Action — the only way anything changes
type ActionKind = "observe" | "propose" | "apply_internal" | "apply_external" | "configure" | "escalate";
type BlastRadius = "read_only" | "compensable" | "irreversible";

// Skill — portable procedure
interface Skill {
  id: string; version: string;
  requires: string[];            // role:cash, connector:qbo, tool:...
  tools: string[];
  validators: string[];
  evals: string[];
  autonomyMax: 0|1|2|3|4;
}

// Connector — read/write/attach/verify
interface Connector { id, capabilities, read(), write(), verify(), health() }

// Evidence — content-addressed, immutable
interface Evidence { hash: string; kind: string; source: string; capturedAt: string }
```

Do not let FinAdvantage’s `SkillPackage`/`Pipeline` types and Yoraito’s `ai_task_definitions` diverge; map both into one manifest.

---

## 8. Revised vertical slices (reuse-aware) — **superseded**

The brand-first, seven-slice plan in `PLAIN-ENGLISH-PLAN.md` is authoritative. This section is retained only as the quarry-based reference.

### Slice 0 — Foundation and de-risking (weeks 1–2)

| | |
|---|---|
| Reuse | Yoraito migrations, RLS, RPCs, audit rail, test suites |
| Work | Freeze canonical copy; remove Supabase runtime; run 204 migrations + 67 SQL test files; fix P0/P1; remove `any` DB casts; secrets/PII scan; sanitize fixtures; CI; define contracts |
| Exit | Clean Postgres 16; all suites green as `authenticated`; no cross-tenant write; no secrets in repo; contracts merged |

### Slice 1 — Close pack + TB + reconciliation (reference slice; superseded by PLAIN-ENGLISH-PLAN v2)

| | |
|---|---|
| Reuse | Yoraito close/tasks/TB/recon/coverage/UI; FinAdvantage `test-data-quickbooks` answer keys |
| Work | One design-partner org; import TB; approve; reconcile bank/AR/AP; coverage; evidence; dashboard |
| Demo | “Here is the close, the exceptions, and the evidence behind every number.” |
| Exit | 90% auto-match on golden data; every displayed number traceable; <10 min onboarding |

### Slice 2 — Journals + write-back (weeks 6–8)

| | |
|---|---|
| Reuse | Yoraito journals + write-back rail; FinAdvantage provider adapters |
| Work | Draft/approve/post; QBO/Xero sandbox; second-person approval; read-back; mismatch path; reversal; audit export |
| Exit | Zero duplicate posts under retry; 100% receipt verification; mismatch blocks next proposal |

### Slice 3 — Agent plane (weeks 9–11)

| | |
|---|---|
| Reuse | Yoraito action registry/approvals/SQL-first views; FinAdvantage tools/skills; OpenWork MCP/browser/sandbox |
| Work | Bank-rec agent and flux agent; one skill manifest; approval binding; model routing; cost budgets; eval harness |
| Exit | Agent proposes, human approves, SQL computes; 0 arithmetic hallucinations; 100% actions audited |

### Slice 4 — Consolidation + assurance + binder (weeks 12–14)

| | |
|---|---|
| Reuse | Yoraito consolidation/FX/assurance; FinAdvantage audit package/PBC/fixed assets |
| Work | Multi-entity group; FX translation; eliminations; NCI; controls; binder/ZIP; auditor read-only |
| Exit | Group statements reconcile; binder exports with intact chain; auditor can re-perform |

### Slice 5 — Long tail + autonomy (weeks 15–17)

| | |
|---|---|
| Reuse | OpenWork computer-use/browser; FinAdvantage provider wrappers; Yoraito custom sources |
| Work | Browser recorder → skill; Tally bridge (India); NetSuite/Sage via adapter; earned autonomy; marketplace |
| Exit | One portal automated end-to-end with evidence; one partner-published skill; zero reversals on L4 skill |

**Why 10–17 weeks, not 26:** Slice 0 is mostly deletion and verification; Slices 1–4 are configuration and integration of existing Yoraito features; only Slice 3 is genuinely new code.

---

## 9. Commercial correction (do not skip)

Yoraito’s `PRODUCTION_PLAN.md` §0a already did the positioning research, and it contradicts parts of the earlier plan:

1. **“AI executes the close with an audit trail” is the most contested position in the category.** Basis, FloQast, BlackLine, Trintech, Oracle, Rillet, Sage Intacct all claim it.
2. **The defensible position is verifiable evidence.** Every vendor claims an audit trail; nobody lets you independently verify one. Hash chain + Merkle anchors + numeric provenance + exportable proof is the moat.
3. **ERP neutrality is the second moat.** Oracle, Sage and Intuit agents do not cross system boundaries; a heterogeneous mid-market is unserved.
4. **CAS margin capture is the third.** Sell per client to firms at a price they keep.
5. **QuickBooks attributes third-party API writes to the human who connected the app.** A neutral layer that records true agent attribution is the counter-example — lead with it.
6. **Do not pitch labour substitution.** AI-native SaaS cohort data shows GRR 40% / NRR 48% vs 63% / 82% traditional; customers churn when the labour actually comes out.
7. **Do not price per seat.** Usage/per-client pricing posts materially better NRR; per-seat is a churn engine in a product that reduces headcount.
8. **CAS economics constrain pricing.** A typical CAS client generates $8,800–$17,900/year at ~50% margin, ~10 clients per FTE. A $12k/year firm-wide tool is one client’s entire fee. Price per client, small enough that the firm keeps the difference.

**Updated recommendation:** beachhead = CAS firms with 10–100 clients on heterogeneous ERPs; wedge = verifiable evidence + reconciliation/close execution; pricing = per client/month (test $99–$299/client, $1–3k/firm minimum) rather than the earlier $2.5–6k/mo, with enterprise custom.

---

## 10. The COA question, resolved by the code

Your instinct is already implemented in Yoraito:

- `source_accounts` holds the client’s accounts as received.
- `account_mappings` + `account_mapping_history` are effective-dated, approved exceptions.
- `coa-suggest.ts` suggests mappings.
- `tb_values` / `account_balances` can carry `account_id = null`; TB approval is independent of mapping.
- `UNMAPPED_ACCOUNT` is a warning, not a blocker.

So: **do not add a canonical COA.** Add the missing layer:

1. `account_role` (derived, per client account): `cash`, `bank_clearing`, `ar`, `ap`, `revenue`, `cogs`, `opex`, `accrual`, `prepaid`, `fixed_asset`, `tax`, `intercompany`, `suspense`…
2. Confidence + provenance (`ledger_type | rule | llm | human`) + model/prompt version.
3. Resolver: skill requires role → resolve to client account; ambiguity → one inline question; cache forever.
4. Corrections are learned per client; no global migration.
5. Cross-client analytics uses a **separate downstream mapping** with provenance, never the operating path.

This preserves Yoraito’s model and delivers the “no mapping project” onboarding.

---

## 11. Licensing, IP, and data hygiene

### 11.1 Ownership and licences

| Asset | Licence/status | Action |
|---|---|---|
| OpenWork (outside `ee/`) | MIT | Keep notices; do not copy `ee/`; rebrand |
| OpenWork `ee/` | EE licence | Avoid or license |
| Yoraito | Closed-source commercial per its plan; repo has multiple remotes/contractors (`kingkong9128`, `neerajkumarsys`, `VyomKulsh2611`) | **Get written IP assignments** from every contributor/contractor before relicensing or open-sourcing |
| FinAdvantage | `package.json` says `PROPRIETARY`; same owner? | Confirm entity ownership and contractor assignments; extract with a provenance log |
| Third-party | Yoraito claims a permissive stack (MIT/BSD/Apache/PostgreSQL) | Run `bun run sbom`; verify no copyleft; keep notices |
| Fixtures | Real HDFC/Tally/client files | Do **not** ship; synthesize or obtain written consent |
| Brand | “Yoraito”, “FinAdvantage”, “OpenWork” are marks | New name/logo; use design tokens as inspiration, not marks |

### 11.2 If you open-source

- **Apache-2.0** for the core (patent grant, enterprise-friendly), hosted/managed connectors and compliance as the paid layer.
- Publish the **action ledger spec**, **skill manifest**, and **connector SDK** as the community surface.
- Keep customer data, connector credentials, model keys, and SOC 2 evidence out of the repo.
- A provenance ledger (`NOTICE`, source repo + commit + author for every extracted file) is non-negotiable when code comes from three codebases and multiple contractors.
- Decide the licence **before** merging code; relicensing later requires every copyright holder’s consent.

### 11.3 Data and secrets cleanup (do first)

- Remove/rotate every `.env*` (FinAdvantage: backend/agents/frontend/tests; Yoraito: `.env`, `.env.local`).
- Exclude `storage/`, `data/`, `logs/`, `test_outputs/`, `agents/*.log`, `live_test_fixtures/`, `Testfiles_BRS/` from any shared repo.
- Scan with `gitleaks`/`trufflehog`; check git history too.
- Replace real bank/TB files with synthetic equivalents; keep the answer keys.
- Confirm no customer names in fixtures, prompts, screenshots, or demo videos.

---

## 12. 30-day extraction plan

| Week | Work | Output |
|---|---|---|
| 1 | Freeze Yoraito as product base; branch; run 204 migrations + 67 SQL test files on clean Postgres 16; remove Supabase runtime; fix MC-001 and direct-write bypasses; remove `any` DB casts; secrets/PII scan | Green baseline; risk register |
| 2 | Write contracts (`Action`, `Skill`, `Connector`, `Evidence`, `RunManifest`); schema diff vs FinAdvantage; sanitize `test-data-quickbooks`; convert `close-test-files` to Yoraito fixtures; IP assignment requests | `packages/contracts`; golden dataset v0 |
| 3 | Slice 1: close cockpit + TB import/approve + bank/AR/AP recon on Yoraito; one design partner; evidence UI | Demo; auto-match/acceptance metrics |
| 4 | Slice 2: journal write-back to QBO/Xero sandbox with read-back; binder export; decide agent runtime; pricing/LOIs | Pilot-ready slice; LOIs |

**Do not** start by porting FinAdvantage code. Start by proving Yoraito’s controls on real-shaped data, then port only the missing domain pieces behind those controls.

---

## 13. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| 1 | Product base | **Yoraito**, frozen and hardened |
| 2 | UI | OpenWork shell; use Yoraito tokens and components |
| 3 | Supabase | Remove runtime, keep Postgres + RLS |
| 4 | Agent runtime | Yoraito SQL-first/AI gateway for close work; OpenWork/OpenCode for exploratory + browser + sandbox |
| 5 | FinAdvantage port scope | Domain services + fixtures + provider adapters; **not** the pipeline/agent-runner architecture |
| 6 | Licence | Decide now: closed commercial, or Apache-2.0 core + hosted. Get contractor IP assignments either way |
| 7 | Beachhead | CAS firms, 10–100 clients, heterogeneous ERPs (validate in 3 design partners) |
| 8 | Pricing | Per client/month; test $99–$299/client, $1–3k/firm minimum; never per seat |
| 9 | Positioning | Verifiable evidence + ERP neutrality + CAS margin; lead with agent attribution (QBO shows the human) |
| 10 | Brand | New name/marks; Yoraito/FinAdvantage/OpenWork names are not licensed |

---

## Appendix A — Yoraito key objects

**Tables:** `close_periods`, `close_period_tasks`, `close_templates`, `close_template_versions`, `close_schedules`, `close_settings`, `close_period_events`, `tb_sources`, `tb_datasets`, `tb_values`, `tb_accounts`, `charts_of_accounts`, `accounts`, `source_accounts`, `account_mappings`, `account_mapping_history`, `reconciliations`, `reconciling_items`, `reconciliation_coverage`, `journal_entries`, `journal_lines`, `journal_writebacks`, `journal_tb_checks`, `consolidation_eliminations`, `audit_events`, `audit_anchors`, `outbox_events`, `action_definitions`, `ai_action_approvals`, `agent_runs`, `agent_run_steps`, `agent_compensations`, `ai_audit_events`, `ai_provenance_gaps`, `org_ai_settings`, `org_ai_model_routes`, `org_ai_user_access`, `erp_*`, `import_*`, `bank_feed_*`, `permissions`, `role_permissions`, `organization_memberships`, `legal_entities`, `entity_hierarchies`.

**Functions:** `has_org_permission`, `has_entity_permission`, `can_view_task`, `transition_task`, `assign_task`, `four_eyes_task_breaches`, `govern_close_period`, `generate_scheduled_close`, `approve_tb_dataset`, `import_tb_dataset`, `open_reconciliation`, `add_reconciling_item`, `age_reconciling_items`, `create_manual_journal`, `post_journal`, `approve_journal`, `assert_journal_balanced`, `assert_posted_journal_immutable`, `propose_journal_writeback`, `approve_journal_writeback`, `begin_journal_writeback`, `finish_journal_writeback`, `resolve_journal_writeback`, `recover_stale_journal_writebacks`, `fx_translate`, `group_section_totals`, `consolidated_sections`, `approve_elimination`, `emit_audit_event`, `assert_audit_intact`, `audit_chain_status`, `record_audit_export`, `action_permitted`, `decide_action_approval`.

## Appendix B — FinAdvantage key services

`closeRunOrchestrator`, `closeLifecycle`, `closeTaskManagement`, `closeTaskEvidenceService`, `closeTaskCertification`, `closeTaskSignoff`, `closeBsSignoff`, `closeFinalVerificationService`, `closeDecertificationService`, `closeAuditPackageService`, `closeAuditPackageZipService`, `auditChainService`, `multiChainAuditService`, `closeFluxService`, `closeFinancialsService`, `closeConsolidationService`, `closeCurrencyService`, `closeCutoffService`, `closeDependencyEvaluator`, `closeAssignmentRuleService`, `closeCalendarService`, `closeCockpitService`, `closeInsightsService`, `bankStatementService`, `bankLedgerMatchPure`, `accountMappingResolver`, `accountMappingSuggest`, `chartOfAccountsImportService`, `trialBalance*`, `journalEntries`, `internalJournalEntryPosting`, `fxTranslation*`, `fxRemeasurement*`, `consolidation*`, `eliminations*`, `intercompany*`, `closeFixedAssets*`, `aiGovernance`, `aiAuditService`, `aiGateway`, `agentStudio`, `agentFlows*`.

## Appendix C — Fixtures to sanitize and keep

- `test-data-quickbooks/` → synthetic golden AR/AP/bank dataset + answer key.
- `close-test-files/EXPECTED_ANSWERS.md` → expected close outputs.
- `Testfiles_Synthetic/` → preferred base for open evals.
- `Testfiles_BRS/`, `live_test_fixtures/`, `storage/`, `data/` → **do not share**; replace with synthetic.

## Appendix D — Read these before changing anything

1. `~/Downloads/supa-manager-pro (1)/AGENTS.md` — architecture rules that must survive.
2. `docs/PRODUCTION_PLAN.md` — target architecture, audit contract, slices, pricing.
3. `docs/slice-0-data-model.md` — schema invariants.
4. `docs/research/MARKET_LANDSCAPE.md` — competitors, pricing, CAS economics.
5. `docs/research/ACCOUNTING_LIFECYCLE.md` — functional map of a large close.
6. `MONTH_CLOSE_CODEBASE_AUDIT_FINDINGS.md` — P0/P1 defects and remediation claims.
7. `~/Finadvantage/finadvantage-ai-platform/MAIN_CODEBASE_REVIEW_2026_09_26.md` — FinAdvantage architecture debt.
8. `INTEGRATIONS_AUDIT_2026_08_10.md`, `AGENT_EXECUTION_AUDIT.md`, `COMPETITIVE_AUDIT_AND_INTEGRITY_STRATEGY_2026_10_08.md` — integration/agent/positioning evidence.
9. `./openwork/AGENTS.md`, `DESIGN.md`, `apps/app/src/react-app/ARCHITECTURE.md` — runtime and design rules.
