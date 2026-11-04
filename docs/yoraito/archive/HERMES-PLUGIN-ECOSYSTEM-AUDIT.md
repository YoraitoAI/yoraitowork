# Hermes Plugin Ecosystem — Audit and Finance Capability Map

| | |
|---|---|
| Local plugin root | `~/ConsultantAINew/aether/plugins` |
| Base/reference | `~/ConsultantAINew/hermes_reference/plugins` |
| Licence | Aether repo MIT (Nous Research); individual plugins may carry their own notices |
| Online catalogs | Hermes official catalog, Awesome Hermes Plugins (219), Awesome Hermes Agent, community lists |
| Purpose | Identify every plugin worth reusing for Yoraito beyond reconciliation |

> **The ecosystem is broad on connectors, memory, platforms and agent ergonomics; it is thin on real accounting semantics.** Use it as a capability quarry, not as the finance core. Yoraito stays a finance capability graph: typed tools, skills, connectors, and a trust rail.

---

## 1. Local plugin inventory

### 1.1 Finance and analysis

| Plugin | Tools / surface | What it is | Verdict |
|---|---|---|---|
| `accounting_pipeline` | 8 tools | CSV/XLSX/PDF → DuckDB DSL pipeline, header detection, audit, templates | **Reuse vocabulary + header detector + audit shape.** Accounting SQL is wrong; see `HERMES-ACCOUNTING-PLUGIN-AUDIT.md` |
| `consulting` | 50+ tools | Financial ratios, trend, QoE, working capital, valuation, concentration, synergy; data profiling; documents; project/findings/decisions; research bank; DuckDB; PPTX/deliverable export; HR/salary | **High-value port** for FP&A, corporate finance, project memory, deliverables |
| `integrations` | 45 tools | QuickBooks read/write (company, invoices, expenses, BS, P&L, create invoice/expense), HubSpot, Jira, Linear, LinkedIn/Meta Ads, Figma, A/B | **Port QuickBooks read path first.** Writes need the trust rail; drop ads/CRM unless needed |
| `consultant-approval` | 1 tool + `pre_tool_call` hook | Session-level approval gate for high-stakes tools, including `pipeline_execute` | **Pattern only.** Not action-bound, not four-eyes, not tenant-scoped |
| `traction` | 26 tools | Marketing: channels, content, email sequences, ads, A/B, lead gen, voice, CRM sync | **Reference only**; not finance |
| `accounting_pipeline/templates.json` | 10 templates | AR/AP aging, bank rec, trial balance, budget vs actual, P&L by dept, period-over-period, sales tax, three-way, credit card | **Vocabulary only.** Several templates are broken; fix before use |

### 1.2 Money, banking, market and payments

| Plugin / online | Surface | What it is | Verdict |
|---|---|---|---|
| `integrations/quickbooks` | 8 tools | One global refresh token + realm; no per-client OAuth, no idempotency, no receipt | **Rewrite as a multi-tenant connector** with OAuth, scopes, token vault, receipts |
| `hermes-finance` (online) | 16 tools | Personal finance DB: spend, budget, transactions, net worth, bills, loans, holdings, cash flow, goals, rules, bank sync; writes wait for approval | **Reference for personal-CFO mode**, not business accounting |
| `Freight Reconciliation` (online) | Domain recon | Carrier invoice / contract / accessorial matching | **Pattern** for domain-specific recon packs |
| Stripe / PayPal / Kite / CoinMarketCap / Financial Datasets / Fxmacrodata (online connectors) | Varies | Payments, market data, FX/macro | **Use for treasury/FP&A data**, subject to provider terms |

### 1.3 Email, calendar, meetings and documents

| Plugin / online | Surface | What it is | Verdict |
|---|---|---|---|
| `gigamail` (online) | MCP + skill | Email and calendar through a local GigaMail MCP; out-of-band human approval for send/delete/calendar writes | **Good pilot pattern**; we should use Microsoft Graph/Google APIs directly in production |
| Google Workspace skill / MCP catalog | Gmail, Calendar, Drive, Docs, Sheets | Needs own Google Cloud project/OAuth client | **Port to our connectors**; avoid a Google Cloud project per firm if possible |
| `teams_pipeline` (local) | Graph runtime | Teams transcripts → summaries, durable state, operator CLI | **Reference** for meeting evidence; Graph admin consent required |
| `google_meet` (local) | 5 tools + hooks | Join Meet, transcribe captions, speak, follow up | **Later**; consent and recording policy needed |
| Otter.ai / Fireflies (online) | OAuth | Meeting transcripts and summaries | **Optional connector**; data leaves the tenant |
| `consulting/document_processor` | `process_document` | Document ingestion/extraction | **Port** for AP/AR and evidence intake |
| `hermes-drive-index` (online) | 3 tools | Local Google Drive full-text index (SQLite FTS5) | **High value** for document search; local index |
| `consulting/pptx_export`, `deliverable_export` | 2 tools | PPTX and deliverable generation | **Reuse** for board packs and audit binders |

### 1.4 Memory, context and learning

| Plugin | Hooks / tools | What it is | Verdict |
|---|---|---|---|
| `memory/hindsight` | `on_session_end` | Knowledge graph, entity resolution, multi-strategy retrieval | **Candidate** for firm memory; cloud option needs DPA |
| `memory/honcho` | `on_session_end` | Cross-session user model, dialectic Q&A | **Candidate** for partner/CFO memory; data residency check |
| `memory/holographic` | `on_session_end` | Local SQLite facts + FTS5 + trust scoring | **Best local default** for firm conventions |
| `memory/openviking` | `on_session_end` | Context database, tiered retrieval | Candidate |
| `memory/retaindb`, `mem0`, `supermemory`, `byterover` | Hooks/tools | Cloud/CLI memory providers | Reference; check data egress |
| `context_engine` | — | Context/compaction engine surface | Reference |
| `hermes-curator-evolver`, `hermes-motif`, `hermes-eval` (online) | Hooks | Skill learning, micro-skill mining, regression evaluation | **High value** for evals and recipe improvement |
| Memory Rewind (online) | Desktop | Version history for memory/skills | **Pattern** for versioned firm memory |

### 1.5 Observability, security and approvals

| Plugin | Hooks / tools | What it is | Verdict |
|---|---|---|---|
| `observability/langfuse` | 6 hooks | Traces conversations, LLM calls, tools | **Reuse pattern**; self-host or internal trace |
| `observability/nemo_relay` | Hooks | NVIDIA NeMo Relay observability | Reference |
| `security-guidance` | `pre_tool_call`, `transform_tool_result` | 25 dangerous-pattern warnings (eval, yaml.load, pickle, XXE, etc.) | **Port** to our tool/file rails |
| `consultant-approval` | `pre_tool_call` | Session approval gate | **Pattern**, replace with action-bound approvals |
| `hermes-ops-kit` (online) | Tools | Credential management, provider health, MCP audit, key rotation, cost | **High value** reference for secrets/cost |
| `Approval Ledger`, `Agent Ledger`, `Artifacts` (online) | Tools/desktop | Local ledgers and artifact library | **Direct conceptual match** to our action ledger/evidence |
| `Airlock`, `Deadbolt`, `Khwarizmi`, `Paperclip` (online) | Hooks/sandbox | Guardrails, exact-text approval, constraint preflight, kernel file sandbox | **Reference** for trust rail |
| `hermes-plugin-guard` (online) | CLI scanner | Static plugin risk scanner | **Use in CI** if we consume third-party plugins |

### 1.6 Platforms, browser and models

| Plugin group | Examples | Verdict |
|---|---|---|
| `platforms/*` | Discord, Google Chat, IRC, Home Assistant, LINE, ntfy, Signal/SimpleX | **Port only notifications/approvals**; Slack/Teams are the finance-relevant ones |
| `browser/*` | Firecrawl, Browserbase, Browser Use | **Optional hosted portal fallback**; OpenWork browser is preferred for local |
| `web/*` | Parallel, Firecrawl, Exa, SearXNG, xAI, DDGS, Brave | **Reuse for standards/tax research with citations**; provider egress policy |
| `model-providers/*` | OpenAI Codex, Gemini, Copilot ACP, OpenRouter, MiniMax, Novita, Arcee | **Reference**; OpenWork already has provider config + local MLX |
| `image_gen/*`, `video_gen/*` | OpenAI, Fal, xAI, Krea | **Marketing/demo only** |
| `dashboard_auth/*` | Basic, self-hosted, Nous | **Reference** for pilot auth; use OpenWork/Den |
| `disk-cleanup` | Hooks | Ephemeral file hygiene | Useful small utility |
| `hermes-achievements`, `kanban` | Desktop/dashboard | Gamification/project board | Not core |

---

## 2. Online ecosystem map

As of October 2026 the reviewed catalog has roughly **349 plugins**; the independent index tracks **219+**. Categories are dominated by:

| Category | Approx. count | Finance relevance |
|---|---|---|
| Tools | 92 | Connectors, document tools, domain verticals |
| Desktop | 92 | Panels, memory views, artifact libraries |
| Memory | 34 | Firm memory, conventions, prior decisions |
| Models | 30 | Provider breadth; OpenWork already covers |
| Automation | 25 | Schedules, session policies, cron |
| Platform | 23 | Slack/Teams/WhatsApp/Google Chat notifications |
| Web | 22 | Research and citations |
| General | 22 | Memory/skill utilities |
| Voice | 9 | Meeting/voice workflows |

Specific finance-adjacent finds:

- **`hermes-finance`** — 16 personal-finance tools, read-mostly, writes require approval. Good UX reference for a “personal CFO” pack; not a business ledger.
- **`Freight Reconciliation`** — a domain reconciliation pack (carrier invoices vs contracts/accessorials). Good proof that vertical recon packs are viable.
- **`Agent Ledger` / `Approval Ledger` / `Artifacts`** — local ledgers and artifact libraries; conceptually close to our run ledger/evidence.
- **`GigaMail`** — email + calendar via MCP with out-of-band approval for writes; a safer pattern than direct mailbox credentials.
- **Google Workspace skill + MCP catalog** — Gmail, Calendar, Drive, Docs, Sheets; own OAuth client required.
- **`Otter.ai` / `Fireflies`** — meeting transcripts and action items; useful for close meetings and audit evidence.
- **`hermes-drive-index`** — local Drive full-text search with SQLite FTS5; Apache-2.0.
- **`hermes-curator-evolver`, `hermes-motif`, `hermes-eval`** — skill improvement and regression testing; directly useful for recipe evals.
- **`hermes-ops-kit`** — secrets, provider health, MCP security, cost; security reference.
- **`Financial Datasets`, `Fxmacrodata`, `Kite`, `Stripe`, `PayPal`, `CoinMarketCap`** — market/payments data for treasury/FP&A.
- **`Composio`, `Upsy`** — hosted unified connectors; broad but third-party data access and cost.
- **`hermes-plugin-guard`** — static scanner for plugin risk; use if we consume community plugins.

**Gap:** there is still no serious **business accounting semantic layer** (multi-entity close, journal grammar, consolidation, tax, audit evidence) in the ecosystem. That remains ours to build.

---

## 3. Finance capability map

| Finance domain | Reusable now | Build/port | Notes |
|---|---|---|---|
| **Close** | `accounting_pipeline` header detect, audit, templates; `consulting` analysis; QuickBooks read | Close graph, period locks, certification, evidence binder | Do not use template bank rec; use our matcher |
| **Treasury / cash** | Stripe/PayPal/Plaid connectors; FX data; `consulting/working_capital` | Cash position, 13-week forecast, bank account mapping | Bank feeds need provider apps |
| **AP / AR** | QuickBooks invoices/expenses; `consulting` aging templates (fix); document processor | 3-way match, approval routing, collections | Email intake via Graph/Gmail |
| **FP&A** | `consulting` ratios/trend/working capital; DuckDB; PPTX/deliverable export | Budget/forecast engine, scenario model, board pack | Deterministic calculations first |
| **Corporate finance** | `consulting` valuation/QoE/synergy; PPTX | Model builder, cap table, debt schedule, M&A workspace | LLM drafts; code computes |
| **Tax** | Web research; Google Workspace; documents | GST/VAT/sales tax/TDS packs, filing prep, notices | Thin ecosystem; jurisdiction packs needed |
| **Audit / controls** | Approval/ledger/artifact patterns; Langfuse/Nemo; security-guidance; Paperclip/Airlock | Action ledger, four-eyes, evidence, auditor portal | Our trust rail is the differentiator |
| **Email / calendar** | GigaMail, Google Workspace, Teams pipeline, Meet | Native Graph/Gmail connectors with approval | Prefer direct APIs over extra MCP layers |
| **Documents** | `process_document`, `hermes-drive-index`, `pptx_export` | Content-addressed evidence, cell anchors, binder | We already have workbook/calc receipts |
| **Memory** | Hindsight/Honcho/Holographic/OpenViking | Firm conventions, prior JEs, mapping memory | Local default for data residency |
| **Research** | `web/*` providers, `Exa`, `SearXNG`, `Brave` | Standards/tax research with citations | Cite, don’t embed copyrighted standards |
| **Platforms** | Google Chat, Slack/Teams gateway, ntfy | Approvals and exception alerts | Notification only, not system of record |
| **Security** | `hermes-ops-kit`, `plugin-guard`, `security-guidance` | Secret vault, policy, plugin scanning | Must-have for firm deployments |

---

## 4. Reuse matrix

### Use now (P0)

1. **`consulting/tools/financial_analysis.py`** — deterministic ratio, trend, working capital, QoE, valuation, concentration, synergy. Port to `finance.analysis.*` with tests.
2. **`integrations/tools/quickbooks.py`** — read path (company, invoices, expenses, BS, P&L). Replace env refresh token with per-client OAuth + receipt.
3. **`consulting/tools/project_tools.py`, `research_tools.py`, `company_context`** — project/findings/decisions/knowledge bank; maps to firm/client memory and decision log.
4. **`consulting/tools/document_processor.py`** — document intake/extraction for AP/AR and evidence.
5. **`consulting/tools/pptx_export.py`, `deliverable_export.py`** — board packs and audit binders.
6. **`consultant-approval`** — pattern for gating `pipeline_execute` and writes; replace with action-bound approvals.
7. **`security-guidance/patterns.py`** — file-write safety warnings.

### Use next (P1)

- **`memory/holographic`** (local) or **Hindsight/Honcho** (with DPA) for firm memory.
- **Google Workspace / GigaMail / Teams / Meet** for email, calendar, meeting evidence.
- **`observability/langfuse`** pattern for run traces; self-host.
- **`web/*` / `hermes-drive-index`** for research and document search.
- **`teams_pipeline`** for transcript-first meeting notes.

### Reference only (P2)

- `traction` (marketing), `image_gen`, `video_gen`, `platforms` beyond notifications, `hermes-achievements`, `spotify`.
- `hermes-finance` for a personal-CFO pack.
- `Freight Reconciliation` as a vertical recon pattern.

### Avoid

- `accounting_pipeline` templates as executable truth.
- `consultant-approval` as the only gate (session-wide, not action-bound).
- Single-realm QuickBooks env tokens in production.
- Cloud memory/meeting providers without data-residency review.
- Hosted browser/search providers for confidential ledgers unless approved.

---

## 5. Quality findings

| Finding | Impact |
|---|---|
| Most local plugins are single-tenant, env-configured | Cannot serve multiple clients/realms without redesign |
| No tenant isolation in consulting/accounting stores | Do not reuse storage layer as-is |
| No tests in the accounting plugin or most consulting tools | Port with fixtures and assertions |
| QuickBooks writes have no idempotency or read-back | Must go through the trust rail |
| `consultant-approval` is session-wide | Not sufficient for maker/checker |
| Templates contain broken accounting logic | Use as vocabulary, fix with tests |
| Memory providers may send data off-box | Prefer local Holographic or self-host |
| Meeting/browser tools collect sensitive data | Consent, retention, residency policy |
| Third-party plugin runtime behavior unverified | Use plugin-guard + review pins |

---

## 6. Integration plan into `financeTools`

Add domain tool groups, each with Zod schemas and MCP descriptors:

| Group | Tools |
|---|---|
| `finance.analysis.*` | `ratios`, `trend`, `working_capital`, `qoe`, `valuation`, `concentration`, `synergy` |
| `finance.connectors.quickbooks.*` | `company`, `invoices`, `expenses`, `balance_sheet`, `profit_loss`, `sync` |
| `finance.project.*` | `create`, `list`, `get`, `finding.add`, `finding.list`, `decision.save`, `decision.list`, `context.save/get` |
| `finance.research.*` | `save`, `search`, `list`, `delete`, `topics` |
| `finance.documents.*` | `process`, `extract`, `export_pptx`, `deliverable` |
| `finance.memory.*` | `remember`, `recall`, `forget`, `version` |
| `finance.email.*`, `finance.calendar.*` | read/search/draft/send-with-approval, events, close calendar |
| `finance.meetings.*` | transcript, summary, action items, evidence |
| `finance.pipeline.*` | `upload`, `plan`, `execute`, `export`, `status`, `modify`, `templates.list/plan` (see accounting audit) |
| `finance.approval.*` | `request`, `decide`, `ledger` (action-bound) |

Rules:

- Read tools are cheap and callable by the agent.
- Writes/proposals require the trust rail and approval.
- Every tool records a run step and receipt.
- No page-specific implementation; pages call tools.

---

## 7. Priority for the next 30 days

1. **QuickBooks read connector** + `finance.analysis.*` ratios/working capital/trend with fixtures.
2. **Document intake** (`process_document`) for AP/AR and evidence, with page anchors.
3. **Project/decision/knowledge tools** for firm memory, mapped to the ledger.
4. **Approval/ledger pattern** from `consultant-approval` + `Agent Ledger`/`Approval Ledger`.
5. **Local memory** (Holographic) for firm conventions; no cloud by default.
6. **Email/calendar** spike with Google Workspace/Graph, read-only first.
7. **Skill/eval loop** from `hermes-curator-evolver`/`hermes-eval` patterns.

---

## 8. Licence and provenance

- Aether is MIT (Nous Research). Individual plugins may have different licences; check each manifest (`plugin.yaml`, LICENSE).
- `security-guidance` patterns are Apache-2.0 from Anthropic, ported by Nous.
- Record source repo, commit, and licence in a `NOTICE` when porting.
- Do not copy client data or credentials from the Aether environment.
- Keep our `ee/` boundary: no EE code into MIT packages.

---

## 9. Sources

Local:

- `~/ConsultantAINew/aether/plugins/*/plugin.yaml`
- `~/ConsultantAINew/aether/plugins/accounting_pipeline/`
- `~/ConsultantAINew/aether/plugins/consulting/`
- `~/ConsultantAINew/aether/plugins/integrations/`
- `~/ConsultantAINew/aether/plugins/consultant-approval/`
- `~/ConsultantAINew/aether/plugins/memory/*`
- `~/ConsultantAINew/aether/plugins/observability/*`
- `~/ConsultantAINew/aether/plugins/platforms/*`
- `~/ConsultantAINew/aether/plugins/browser/*`, `web/*`, `model-providers/*`

Online:

- Hermes official plugins — https://github.com/NousResearch/hermes-official-plugins
- Nous plugin catalog — https://hermes-agent.nousresearch.com/docs/plugins/by/nousresearch
- Awesome Hermes Plugins — https://hermes-plugins.korchasa.dev/
- Awesome Hermes Agent — https://github.com/0xNyk/awesome-hermes-agent
- Plugin catalog guide (349 entries) — https://hermesagents.net/blog/hermes-agent-plugin-catalog-guide/
- `hermes-finance` — https://hermes-agent.nousresearch.com/docs/plugins/hermes-finance
- `gigamail` — https://hermes-agent.nousresearch.com/docs/plugins/gigamail
- Hermes integrations — https://hermes-agent.ai/integrations
- Connector overview — https://upsy.ai/guides/hermes
- MyHermes connectors — https://www.myhermes.cloud/docs/connectors
- Radar chief-of-staff — https://github.com/Danservfinn/hermes-plugin-radar
