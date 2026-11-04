# Yoraito Platform Plan — The Finance Team's Agent Workspace

| | |
|---|---|
| Brand | **Yoraito** |
| Base | OpenWork (MIT outside `ee/`) |
| First vertical | Close, reconciliation, and evidence |
| Long-term scope | Anything a controller, CFO, treasury, FP&A, AP/AR, tax, or audit team does on top of the ERP |
| Deployment | Desktop first, cloud optional, local model optional, user-configurable |
| Date | 2026-10-30 |

> **One sentence:** Yoraito is a chat-first finance workspace where an agent can read the ledger, email, bank, documents, and spreadsheets, do the work, and leave a receipt for every number and every action — on the user's desktop or in the cloud, with a cloud or local model.

> **Implementation status (30 Oct 2026):** 17 typed finance tools are live — statement parse, bank rec, calculation receipt, local model probe/chat, seven analysis tools (ratios, CCC, QoE, valuation, concentration, synergy, trend), and five QuickBooks **read** tools. The ask-first copilot routes plain-English questions to those tools and shows the tool and result hash. Writes await the approval rail. See `PLAIN-ENGLISH-PLAN.md` §1.2–1.5 for the current capability graph and P0/P1/P2 plan.

---

## 0. Non-negotiable: add, do not remove

Yoraito is built on OpenWork. We add a finance layer; we do not remove OpenWork capabilities.

- Keep chat, sessions, files, terminal, browser, computer use, skills, plugins, MCP, automations, providers, desktop, web, self-host, CLI, and remote clients working.
- Prefer extension points, packages, flags, and new routes over edits to core.
- A capability removal needs an ADR, written approval, migration, and a release note.
- Every slice runs `CAPABILITY-BASELINE.md`; a regression blocks it.
- See `AGENTS.md` for the full rule and definition of done.

---

## 1. Product framing: platform, not a close tool

Close is the **first vertical** because it is painful, recurring, and proves the trust rail. It is not the boundary.

| Layer | What it is | Examples |
|---|---|---|
| **Yoraito** | The agent workspace: chat, files, email, browser, skills, recipes, approvals, evidence | “Ask Yoraito”, “run this monthly”, “show your work” |
| **Finance data layer** | A normalized view over ERPs, banks, documents, email, spreadsheets | entities, accounts, periods, transactions, invoices, emails |
| **Trust rail** | Action registry, approvals, calculation receipts, hash-chained ledger, replay | every action and number is provable |
| **Domain packs** | Skills, checks, and connectors for a finance function | Close, Treasury, FP&A, AP/AR, Tax, Audit, Corporate Finance |
| **Connectors** | APIs and fallbacks to systems of record | QBO, Xero, NetSuite, Sage, Zoho, Tally, banks, Graph, Drive |

The platform is general. The depth arrives as domain packs. A user who only needs close gets close; a CFO who needs cash, budgets, board packs, and email gets those too.

---

## 2. Scope map — what a finance team actually does

| Domain | Tasks | First release? |
|---|---|---|
| **Close & consolidation** | Task management, bank/AR/AP recs, accruals, prepaids, fixed assets, FX, eliminations, flux, tie-outs, certification, audit binder | **Yes — first vertical** |
| **Cash & treasury** | Cash position, 13-week forecast, bank account mapping, sweep proposals, debt/interest, FX exposure, covenant tracking | Next |
| **AP / AR** | Invoice capture, 3-way match, approval routing, collections, ageing, vendor/customer queries | Next |
| **FP&A** | Budget vs actual, variance commentary, driver-based forecast, scenario planning, board pack, KPI pack | Phase 3 |
| **Corporate finance** | Models, valuation, M&A support, cap table, debt schedule, scenario analysis, investment memos | Phase 4 |
| **Tax & compliance** | GST/VAT/sales tax, TDS, reconciliations, filing prep, notices, provision support | Phase 4 |
| **Audit & controls** | Control tests, evidence requests, PBC lists, sampling, tie-outs, audit portal | Cross-cutting from day 1 |
| **Email & calendar** | Triage, extract requests, chase documents, draft replies, schedule close meetings, meeting notes | Cross-cutting from day 1 |
| **Documents & spreadsheets** | Excel/Word/PDF/CSV, cell-level evidence, recalculation, PDF rendering | Cross-cutting from day 1 |

“Everything a finance team does” is a **platform promise**, delivered as skills and connectors, not as twenty modules on day one. The shell and trust rail are built once; each domain is a pack.

---

## 3. Architecture on OpenWork

```
┌──────────────────────────────────────────────────────────────────────┐
│ Yoraito (OpenWork shell)                                        │
│ chat · projects · files · email · browser · skills · recipes ·       │
│ approvals · evidence · views                                         │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Finance layer (new)                                                  │
│ data graph · entity/period/account model · role mapping · views      │
│ skills library · domain packs · recipe/flow runner                   │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Trust rail (new)                                                     │
│ action registry · approvals · calculation receipts · replay ·        │
│ evidence · hash-chained ledger · audit export                        │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Connectors                                                           │
│ ERP APIs · banks · Microsoft Graph · Google · payroll · AP · tax ·   │
│ files · browser fallback                                             │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Runtime                                                              │
│ desktop agent (OpenCode) · cloud/headless runner · sandbox           │
│ cloud model · local model (Ollama/MLX/vLLM) · BYO key                │
└──────────────────────────────────────────────────────────────────────┘
```

**Principle:** OpenWork stays the agent runtime and workspace. Yoraito adds the finance data model, trust rail, connectors, skills, and views. We do not build a second agent runtime or a second UI shell.

---

## 4. Local models — yes, with limits

**Yes, it can work with Ollama, MLX, LM Studio, vLLM, or any OpenAI-compatible endpoint.**

OpenWork already supports custom OpenAI-compatible providers. We add:

- A **model capability registry**: context window, tool calling, JSON mode, vision, latency, cost.
- **Per-task routing**: local for sensitive/simple work, cloud for complex work, or local-only for air-gapped firms.
- **Per-run pinning**: the run manifest records the model and version, so replay/audit is honest.
- **Fallback**: if a local model fails a tool call or a check, the run pauses and asks; it does not silently switch to a cloud model.

What local models are good at:

- Document extraction and summarization.
- Email triage, classification, drafting.
- Simple Q&A over files.
- PII-sensitive tasks that must not leave the machine.

What they are not good at (today):

- Long multi-step reconciliation with many tools.
- Complex SQL/code generation.
- Judgment-heavy accounting decisions.

Recommendation:

| Task | Model |
|---|---|
| Extraction, email, drafting, classification | Local 8B–32B is often enough |
| Reconciliation, complex planning, code/SQL | Strong cloud model, or a large local model (70B class) if hardware allows |
| Air-gapped | Local-only; reduce scope and use more deterministic checks |

MLX: if the server exposes an OpenAI-compatible API with tool calling, it works. If not, add a thin adapter. Test each model against the finance skill evals; do not assume.

---

### 4.0 The installer downloads a model (one click)

Accountants should not install Ollama, pick a GGUF, or open a terminal. First run:

1. Privacy note.
2. **On this computer / In the cloud / Both.**
3. Hardware check → recommends **Essential**, **Professional**, or **Power** in plain language.
4. Download with progress, pause/resume, checksum verification.
5. Quick test (sample email, invoice, tool call).
6. Ready; default routing set.

Details: `LOCAL-MODEL-INSTALL.md`.

- Do not bundle weights in the base installer; download on first run.
- Offer an offline installer/USB import for air-gapped firms.
- Local for extraction/email/simple work; cloud or a large local model for complex close.
- No silent cloud fallback.

### 4.1 How this compares to Copilot and Claude Cowork

| | Microsoft Copilot | Claude Cowork | Yoraito |
|---|---|---|---|
| Home | Microsoft 365 | Claude desktop/web/mobile; cloud sessions + local file bridge | OpenWork desktop + cloud; chat-first |
| Strength | Distribution, Office, enterprise governance; expanding finance skills and QBO/Xero/Zoho plug-ins | Reasoning, files, browser, long tasks, scheduled workflows | Finance data model, cross-system actions, evidence, repeatability |
| ERP/bank/email | Microsoft-centric; finance skills growing | Generic connectors; no accounting logic | QBO/Xero/NetSuite/Sage/Zoho/Tally + bank + Microsoft 365 |
| Evidence | Activity logs; no cell/action receipt chain | Activity logs; no finance audit rail | Cell receipts, hash chain, run manifest, auditor export |
| Repeatability | Workflows; limited deterministic replay | Scheduled/reusable workflows; model re-runs | Frozen recipes, cached/plan replay, drift detection |
| Deployment | Microsoft cloud/tenant | Cloud by default; desktop for local files | Desktop, cloud, private cloud, on-prem; local model |
| Multi-client firms | Limited | Not designed for it | Client/entity workspaces, firm recipes |

Copilot and Cowork are strong general assistants. Yoraito wins when the work must happen in the systems of record and be **provable and repeatable**.

---

## 5. Integrations — how we connect to QuickBooks and everything else

### 5.1 Three levels

1. **API connectors** — preferred. OAuth/API key, read and write, receipts.
2. **Aggregators** — one integration, many systems (Merge, Codat). Good for the long tail; less control and extra cost.
3. **Browser/desktop fallback** — for systems with no API (legacy portals, Tally on a LAN, bank portals). Recorded, allowlisted, human-approved, evidenced.

### 5.2 What “creating an application” means

Every major provider requires **us** (or the customer, for private apps) to register an app:

| Provider | What is required | Notes |
|---|---|---|
| **QuickBooks Online** | Intuit developer account, app, OAuth2 redirect URIs, accounting scope, sandbox company, production app review | Per-realm tokens; rate limits; minor version header |
| **Xero** | Xero developer app, OAuth2 scopes, redirect URIs, app review for public use | Per-tenant connections; token refresh |
| **NetSuite** | Integration record, token-based auth or OAuth2, SuiteQL/REST permissions | Often needs account admin; sandbox |
| **Sage Intacct** | Developer account, sender ID/API key, company/user credentials | XML API; company-specific |
| **Zoho Books** | API console app, OAuth2, data-centre-specific endpoints | Per-region |
| **Tally Prime** | No cloud API; local XML/HTTP gateway + TDL; a local bridge on the firm’s LAN | Browser fallback if the bridge is not available |
| **Microsoft 365** | Entra app registration, delegated or application permissions, admin consent | Mail, calendar, files; region-specific Graph endpoints |
| **Google Workspace** | OAuth client, scopes, verification for sensitive scopes | Gmail/Drive |
| **Banks** | Plaid/TrueLayer app, client ID/secret, sandbox, production approval | Or statement upload |
| **Payroll / AP / tax** | Provider-specific apps or aggregator | Gusto, ADP, Bill.com, Ramp, Stripe, Avalara, TaxJar |

Practical sequencing:

- **Pilot:** QBO sandbox, Xero sandbox, Microsoft Graph (mail/calendar/files), CSV/Excel, one bank feed sandbox. Private/test apps are enough.
- **Production:** public app review for Intuit/Xero; security questionnaires; data processing agreements; token storage and rotation.
- **Long tail:** Merge/Codat for NetSuite/Sage/Dynamics/Zoho until volume justifies native.
- **Tally/legacy:** local bridge or browser recording.

**Desktop native apps** are a fallback, not the plan. If a system has no API, we use OpenWork’s browser/computer-use with consent, allowlists, and a recording. It is slower and brittle; we say so.

### 5.3 Data model for breadth

A normalized finance view:

- `organization`, `client`, `entity`, `period`
- `account`, `account_role` (derived, client-native)
- `transaction`, `journal`, `invoice`, `bill`, `payment`
- `bank_account`, `bank_transaction`, `statement`
- `document`, `email`, `thread`, `attachment`
- `budget`, `forecast`, `kpi`
- `action`, `approval`, `receipt`, `evidence`, `run`
- `skill`, `flow`, `connector`, `policy`

Each connector maps into this view; the agent works on the view, not on 20 different APIs.

---

## 6. Email, calendar, and documents

Microsoft 365 and Google Workspace are first-class, because finance work starts in the inbox.

- **Mail:** read, search, summarize threads, extract requests, attach documents, draft replies, send with approval.
- **Calendar:** close calendar, meeting prep, notes, follow-ups.
- **Files:** OneDrive/SharePoint/Drive, versioned, content-addressed.
- **Permissions:** delegated user access is the default; app-only access only for shared mailboxes/files with admin consent.
- **Audit:** every read and send is recorded; sending always requires approval unless policy says otherwise.

This is where Yoraito can beat Copilot: Copilot can draft an email; Yoraito can find the invoice, check the ledger, draft the reply, attach the evidence, and record the action.

---

### 6.1 Recipes, new data, and changing shapes

A saved recipe is a form with input slots, not a fixed file path.

- **Same shape, same method** → cached replay, no model.
- **Same shape, new data** → plan replay, same steps, new numbers.
- **Changed shape** → pause, show the diff, ask one question, store the new mapping, version the recipe.
- **Unknown file** → profile, classify, propose a mapping, preview, confirm; quarantine if unresolved.
- **Unstructured documents** → OCR/extraction with page anchors and confidence; human review on low confidence.
- **APIs** → keep the raw payload, map into the finance view, preserve unknown fields.

Validation is separate from mapping: debits = credits, totals match, no duplicate rows, period in range, account roles valid. A mapping is never allowed to silently produce a plausible wrong number.

---

## 7. Dashboards and views

Yes, but as **views over the same evidence**, not a module maze.

- Close cockpit: entities × periods, exceptions, blockers, certification.
- Cash view: balances, 13-week forecast, unmatched items.
- AP/AR view: ageing, exceptions, promises.
- Budget vs actual: variance, materiality, owner of explanation.
- Board pack: generated artifact, not a separate BI tool.
- Audit view: provenance, chain status, open evidence.

Each view is exception-first and clickable. No separate data warehouse required at the start.

---

## 8. The FinAdvantage pilot

**Goal:** give the FinAdvantage team a local build they can install and test on their own machines, with their own (or sanitized) data, without sending data to us.

### 8.1 What we ship

- **Yoraito desktop app** (macOS and Windows), signed or with clear install instructions.
- Local server + local workspace; optional cloud runner.
- **Model choice:** local Ollama/MLX, or their own API key.
- **Demo tenant** with synthetic data, plus a way to connect their sandbox QBO/Xero and Microsoft 365.
- **No-ERP / no-CRP mode:** the user shows the work in a browser or drops a file; the agent observes, records, extracts, and builds a draft recipe. No credentials stored.
- **Five tasks** for the pilot:
  1. Bank reconciliation with a cell-level Excel receipt.
  2. Flux/variance analysis with evidence.
  3. Journal proposal, approval (dry run), and reversal.
  4. Outlook triage: find the request, find the invoice, draft the reply, attach evidence.
  5. Cash position across bank accounts + a one-page view.
- **Playwright demo:** a recorded, scripted walkthrough per task; video + screenshots + trace.
- **Feedback:** in-app rating, task time, trust score, issue capture; local logs; telemetry off by default.

**Controlled environment:** local install, no production writes, local audit export, IT install checklist, no cloud dependency required.

### 8.2 What FinAdvantage provides

- 3–5 users on Mac/Windows.
- Sanitized client data or a sandbox company.
- Permission to install the app (IT).
- Sandbox QBO/Xero apps or test credentials; optional Microsoft 365 test tenant.
- Two weeks of testing and a feedback session.

### 8.3 How we prove it is better than Copilot

Run the same five tasks in Copilot and Yoraito, and measure:

| Measure | Copilot / Claude Cowork | Yoraito target |
|---|---|---|
| Task completion | Drafts text | Completes the task in the ledger/files |
| Evidence | None | Every number clickable; receipt |
| Repeatability | None | Recipe runs next month |
| Multi-system | Office only | Ledger + bank + email + files |
| Writes | Cannot post | Propose → approve → post → receipt |
| Audit | Activity log | Hash-chained ledger + cell/action receipts + export |
| Local model | No | Yes, optional |

We should not claim to beat Copilot at generic chat. We beat it at **finance work with evidence and repeatability**.

---

## 9. Brand

Brand: **Yoraito**.

Possible structure:

- **Yoraito** — the platform.
- **Yoraito Close** — close and consolidation pack.
- **Yoraito Treasury** — cash and forecasting.
- **Yoraito FP&A** — budgets, variance, board pack.
- **Yoraito Audit** — evidence and auditor portal.

Confirm the trademark and domain before launch. Not legal advice; do a search.

Avoid “Copilot” in the name. It invites a comparison we do not need on generic chat.

---

## 10. Roadmap

| Phase | What ships | What it proves |
|---|---|---|
| **A. Work + close** | Brand shell, calculation receipts, bank rec, **FinAdvantage pilot**, journal approval/posting, recipes, email intake | The trust rail and the first vertical |
| **B. Treasury + AP/AR** | Cash position, 13-week forecast, AP/AR ageing, collections, approvals | The assistant is useful beyond close |
| **C. FP&A** | Budget vs actual, variance commentary, forecast, board pack, scenarios | CFO-level value |
| **D. Corporate finance + tax + audit** | Models, debt, tax recon, control tests, audit portal | Full finance team coverage |

Cross-cutting from day one: connectors, skills, local models, audit rail, views, permissions.

---

## 11. What changes in the current docs

- The product is **Yoraito**, a finance assistant; close is the first vertical.
- The product is a finance assistant; close is the first pack, not the boundary.
- Add local-model support and the connector/app-registration plan to the technical plan.
- Add the FinAdvantage pilot as the first external milestone.
- Keep the brand-first Slice 1 and the calculation/Excel audit as Slice 2.

---

## 12. Next 10 days

| Day | Work | Output |
|---|---|---|
| 1–2 | Confirm name/spelling; brand assets; fork OpenWork; `packages/brand` | Fork + brand package |
| 3–5 | Tokens, fonts, shell, installer | Branded desktop build |
| 6–7 | Local model config (Ollama/MLX) + model capability registry | “Use local model” works |
| 8–9 | Calculation receipt + spreadsheet number card | Click a number, see proof |
| 10 | Pilot runbook + demo tenant + five-task script + Playwright demo harness | FinAdvantage pilot plan and recorded demo |

**The first external milestone:** a local Yoraito build the FinAdvantage team can install and run through the five tasks.
