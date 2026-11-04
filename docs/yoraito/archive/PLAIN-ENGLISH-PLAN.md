# Plain-English Plan v3 — Yoraito on OpenWork

_Updated 30 October 2026: slices 1–3 and the pilot are built; the finance tool registry, analysis pack, QuickBooks read connector, and finance copilot surface are now working._

> **Architecture update, 31 October 2026:** the “one typed tool per capability” framing is superseded. The unit of automation is a versioned **Flow** over reusable **Operations**. See `FLOW-ENGINE-PLAN.md`.

This is the delivery plan in simple language. It starts with **brand and look**, then builds the finance spine in vertical slices. **Close is the first vertical, not the whole product** — see `YORAITO-PLATFORM-PLAN.md` for the full finance scope (treasury, AP/AR, FP&A, corporate finance, tax, audit).

---

## 1. What we are building

A **chat-first finance workspace** — Yoraito — that feels like working with a junior accountant who can also use email, Excel, the ledger, the bank, and the browser.

You ask. The agent works on your files, ledger, documents, and browser. You see every step. You approve anything that changes the books. Then you can **save the method as a recipe** and run it again next month.

Three things make it different:

1. **It works in chat, with your files** — Cowork-like, not a grid of dashboards.
2. **Every action leaves a receipt** — who did it, with what data, what changed, who approved, and how any calculation was checked.
3. **The work can be repeated** — a saved recipe runs again with new files, without the agent inventing a new method.

---

## 1.1 Non-negotiable: we only add

Yoraito is an enhancement of OpenWork, not a replacement.

- Do not remove, disable, hide, or regress chat, sessions, files, terminal, browser, computer use, skills, plugins, MCP, automations, providers, desktop, web, self-host, CLI, or remote clients.
- Add a finance feature as a package, skill, connector, route, or panel.
- Change a default behind a feature flag; keep the old behavior available.
- Replace a surface by adding the new one and keeping the old route until a deprecation is approved.
- Removing a capability requires an ADR, written approval, migration, and a release note.

Every slice runs `CAPABILITY-BASELINE.md`. A regression blocks the slice. See `AGENTS.md`.

---

## 1.2 What is already built

| Slice | What works now | Where |
|---|---|---|
| 1. Brand and shell | Yoraito tokens, Inter + IBM Plex Mono, accounting components, brand board, shell wordmark | `openwork` branch `yoraito/slice-1-brand` |
| 2. Calculation receipts | Bounded formula evaluator, cell anchors, cached vs recalculated, SHA-256 receipt, stale/missing cases, engine switch | same branch |
| 3. Bank reconciliation | CSV/TSV/XLSX parsing (HDFC/Chase/QBO), deterministic matcher, six exception types, receipts, user-driven upload | same branch |
| Pilot | Read-only five-task FinAdvantage workspace, MLX status, screen “watch me”, JSON report, 6.2 MB local bundle | same branch |
| Finance tools | 34 typed tools: statement parse, bank rec, calculation receipt, local model probe/chat, seven analysis tools, five QuickBooks read tools, recipe run/freeze; stdio MCP server | `apps/app/src/finance/tools`, `apps/app/src/finance/mcp` |
| Embedded sidecar | Desktop sets the bundled sidecar path; server injects `yoraito-finance` into the engine config; user entries still win | `apps/server/src/builtin-finance-mcp.ts`, `apps/desktop/electron/runtime.mjs` |
| Chat evidence card | `yoraito-finance_*` tool calls render a Yoraito card with metrics, raw result, provenance, fingerprint | `apps/app/src/components/tools/finance-evidence.tsx` |
| Recipes/replay | Frozen recipe hash, cached/plan replay, drift/missing-input pause, step receipts, stable run hash, memory/file stores, recorder + validator, save/list/get/run-stored MCP tools | `apps/app/src/finance/recipes` |
| Approvals/journal | Hash-bound approval, four-eyes, journal validation, local commit receipt, propose/approve/commit/list, QuickBooks post/read-back/void on a fake server | `apps/app/src/finance/approvals`, `apps/app/src/finance/journal`, `apps/app/src/finance/connectors/quickbooks` |
| Analysis pack | Ratios, working capital/CCC, quality of earnings, DCF + multiples, concentration/HHI, synergy, trend | `apps/app/src/finance/analysis` |
| QuickBooks read | Company, invoices, expenses, balance sheet, P&L; OAuth refresh, typed failures, request IDs, fake-server tests | `apps/app/src/finance/connectors/quickbooks` |
| Finance copilot | Plain-English question → deterministic tool → visible tool name/result/hash → optional MLX explanation | `finance-copilot.html` |

Verification at this point: 21 brand tests; 28 calculation/local-model tests (2 live tests skipped unless configured); 37 bank-rec tests; 7 pilot tests; 24 analysis/tool/QuickBooks/MCP tests; 4 copilot tests. Typecheck and app build pass. No OpenWork capability was removed.

## 1.3 The out-of-the-box promise

The first-run experience should not be a module picker. It should be one ask box and a safe default.

**Install → connect or drop files → ask.** That is the whole setup.

The five “magic” moments we optimise for:

1. **Ask anything finance.** “What is our CCC?”, “value us at 8x”, “is earnings quality high?”, “who are we concentrated with?”, “what would this merger add?” — the agent routes to a deterministic tool.
2. **The tool is visible.** Every answer shows `finance.analysis.working_capital`, not “the model thinks”. The model explains; it does not calculate.
3. **Every number has evidence.** Tool name, inputs, result hash, period/entity, and a link to the raw result.
4. **One-click local explanation.** MLX on the user’s machine explains the result in plain language, with no cloud call.
5. **The next action is obvious.** “Turn this into a recipe”, “export evidence”, “open the exception”, “post after approval”.

The default is read-only. Writes only happen through propose → approve → commit → receipt → verify.

## 1.4 Capability graph

```
User question / file / email
        │
        ▼
Intent + evidence planner  ──►  recipe / run manifest
        │
        ▼
financeTools (one registry; UI, recipes, agent all call it)
  ├─ read:   statement.parse · bank_rec.match · analysis.* · quickbooks.*
  ├─ model:  local_model.probe · local_model.chat
  └─ write:  propose → approve → commit → receipt → verify   (next)
        │
        ▼
Evidence card: tool · inputs · result hash · period/entity · exceptions
        │
        ▼
Chat answer + next actions + export / recipe / ledger
```

**Rule:** pages compose tools. A page must not contain a second matching, parsing, or valuation implementation.

## 1.5 Execution plan — P0, P1, P2

### P0 — “It answers real finance questions out of the box” (current)

| Work | Why it matters | State |
|---|---|---|
| 34-tool registry + stdio MCP server | One contract for UI, agent, recipes | **Done** |
| Analysis pack (ratios, CCC, QoE, valuation, concentration, synergy, trend) | Answers CFO/FP&A/corporate-finance questions without a spreadsheet | **Done** |
| QuickBooks read connector | The first real system of record | **Done (read)** |
| Finance copilot surface | Proves ask-first routing + visible tools | **Done (demo surface)** |
| Register the finance MCP server in the app; wire the copilot router into OpenWork chat | Make the magic the default, not a demo page | **Auto-registration + card + real engine connection done; chat routing next** |
| Xero read + bank CSV/PDF ingest | Cover the next two systems a finance team has | Next |
| Evidence card component reused in chat | Every answer looks auditable | Next |
| One-click local model on first run | Accountant never sees a terminal | Next |

**P0 exit:** a new user can install, connect QuickBooks or drop a bank/GL file, ask ten common finance questions, and get a correct, traceable answer with a visible tool path.

### P1 — “It does the monthly work and proves it”

| Work | Why it matters |
|---|---|
| Journal propose → approve → post → read-back → receipt → reversal | **Local + fake QuickBooks path done; real sandbox next** |
| Recipe record + author to one `flow.json`; cached/plan replay | **Core replay, persistent library, recorder/validator done; keep it chat-first rather than a separate library UI** |
| Document pack: invoice/bill/contract extraction with page anchors | AP/AR and audit evidence |
| Email triage + chase + draft reply via MIT Google/Microsoft connectors | **Read/search/attachment hash done; draft/send/chase next** |
| Tax/GST reconciliation pack; audit PBC pack | Expands from close into compliance and audit |
| Multi-entity/period switcher + consolidation view | Firms and groups, not one company |

**P1 exit:** a controller runs a full close cycle in chat, approves entries, exports an evidence pack, and reruns the same recipe next month.

### P2 — “It is the finance team’s workspace”

| Work | Why it matters |
|---|---|
| Browser “watch me” → recipe for portals with no API | Banks, tax portals, legacy ERPs |
| Multi-client firm workspace + firm recipes + permissions | Accounting firms are the distribution wedge |
| Marketplace/skills packs + connector SDK | Depth without bloating the core |
| Offline audit verification + auditor read-only portal | The audit pack becomes a product |
| Enterprise controls: SSO, retention, data residency, on-prem | Larger firms and regulated clients |

**P2 exit:** a firm serves many clients from one workspace with isolation, reusable methods, and offline-verifiable evidence.

### Sequencing rule

Do **not** start P1 writes before P0 evidence is visible in chat. A write without a visible read path is a trust failure. Do **not** start P2 breadth before P1 recipes replay reliably. Depth beats module count.

---

## 1.6 Integrations — native vs missing

OpenWork provides local files/terminal/browser/computer use natively. Its Google Drive, OneDrive/SharePoint, Gmail, Outlook, and calendar connectors live in **`ee/`/Den**, which has been removed from this fork for licensing reasons. We therefore treat them as unavailable.

The MIT path is documented in `OPENWORK-INTEGRATIONS.md`:

- Microsoft 365: `Softeria/ms-365-mcp-server` (MIT) for Outlook, OneDrive, SharePoint, shared mailboxes.
- Google Workspace: `taylorwilsdon/google_workspace_mcp` (MIT) for Gmail, Drive, Calendar.
- Both are bundled as audited, commit-pinned sidecars, not copied into the finance code.
- We add `finance.email.*`, `finance.drive.*`, attachment save, and evidence receipts on top.

Yoraito now has read-only Google/Microsoft email and drive tools in MIT code. Still missing: draft/send, attachment-to-workspace, invoice ingestion, chase state, immutable evidence, and upload. Do not import or copy `ee/` code.

## 1.7 Standalone isolation

YoraitoWork must never share OpenWork's session database, server registry, engine config, provider auth, or MCP auth. `apps/desktop/electron/yoraito-isolation.mjs` sets the isolation env only for `flavor: yoraito`; the OpenWork build is unchanged. Full path map and verification: `ISOLATION.md`.

## 1.8 Architecture checkpoint

The system boundary is documented in `ARCHITECTURE.md`: Electron → embedded OpenWork server → own managed OpenCode child → finance MCP sidecar. State ownership is in `ISOLATION.md`. No shared OpenWork session DB, registry, engine config, or auth.

## 1.9 Standalone app — embedded, not configured

The finance MCP server is an **internal sidecar**, not a user-facing setting. Full detail: `STANDALONE-YORAITOWORK.md`.

```text
YoraitoWork.app
├── OpenWork desktop shell (Electron)
├── OpenCode engine
├── Yoraito renderer (brand, chat, evidence)
└── finance-mcp sidecar (34 tools)
```

At startup, Electron points `YORAITO_FINANCE_MCP_SERVER` at the bundled sidecar. The server merges `yoraito-finance` into the engine config before user MCP entries, so the agent has the tools without Settings. Packaged builds use Electron-as-Node; dev uses Bun.

The chat then routes `yoraito-finance_*` calls to `FinanceEvidenceCard`: tool, metrics, raw result, provenance, and a SHA-256 fingerprint. All other MCP tools keep OpenWork’s existing renderer.

**Built, launched, and sidecar-verified:** unsigned macOS `YoraitoWork.app` with `com.yoraito.work`, separate helpers, and `Resources/finance-mcp`. A workspace created via IPC starts the bundled finance sidecar. Still required: human first-run screen, signed/notarized DMG, full model-to-card UI E2E, and Windows/Linux. The correct build is Electron Builder with `appId com.yoraito.work`, `productName YoraitoWork`, matching helpers and its own user data. Never hand-copy `/Applications/OpenWork.app`; that invalidates the signature. See `PACKAGING-YORAITOWORK.md`.

## 2. How we work with OpenWork (fork, submodule, or subdomain?)

Short answer: **fork it, keep an `upstream` remote, and merge regularly.**

| Option | What it really means | Verdict |
|---|---|---|
| Host OpenWork at `app.yourdomain.com` | You are only changing where it runs, not the code | Not enough — we need flow/replay/ledger changes |
| Git submodule / subtree | Pins OpenWork to one commit; you still bump it by hand | Worse than a fork, more CI pain |
| Consume published packages | Only some packages are published; the app/server/desktop are not library-shaped | Not viable for deep changes |
| **Fork to your org + `upstream` remote** | Your copy, your changes, but you can pull OpenWork updates whenever you want | **Recommended** |

How the fork works in practice:

1. Fork `different-ai/openwork` into your GitHub org.
2. Add the original as `upstream`.
3. Keep product code in a thin layer: `packages/brand`, `packages/flows`, `packages/replay`, `packages/ledger`, `packages/connectors`, `packages/accounting-skills`.
4. Edit OpenWork core only at integration points (theme tokens, route, tool registration, packaging).
5. Every week (or every release), a bot or a person merges `upstream/dev` into a `sync/upstream` branch and opens a PR. CI runs. You review.
6. Keep `UPSTREAM.md`: last merged commit, date, conflicts, decisions.

You are never “locked in” by the fork. You are pinned at each release, and you choose when to move. The real cost is conflict resolution, which stays small if core edits stay small. Budget about one day a month.

Licence: everything outside `ee/` is MIT. Keep the notices. Do not copy `ee/` code.

---

## 3. Where the agent runs

**User-configurable. We follow what OpenWork exposes.**

- Desktop: local agent, local files, local browser. Default for chat.
- Cloud/server: runs while you sleep, many clients at once. Optional.
- Per workspace or per run, the user can choose.

No product decision needed. We do not invent a third runtime.

---

### 3.1 How this compares to Copilot and Claude Cowork

| | Microsoft Copilot | Claude Cowork | Yoraito |
|---|---|---|---|
| Where it lives | Inside Microsoft 365 | Claude desktop/web/mobile; cloud sessions + local file bridge | OpenWork desktop + cloud; chat-first |
| Best at | Drafting, Excel, search, meetings — and now some finance skills | Research, files, browser, long documents, scheduled tasks | The finance work itself, with proof |
| ERP/bank/email | Expanding (QBO/Xero/Zoho plug-ins, finance skills) but Microsoft-centric | Generic connectors; no accounting logic | Cross-system QBO/Xero/NetSuite/Sage/Zoho/Tally + bank + Microsoft 365 |
| Evidence | Activity logs; no cell/action receipt chain | Activity logs; no finance audit rail | Cell-level receipts, hash-chained ledger, auditor export |
| Repeatable recipes | Copilot Cowork workflows; limited deterministic replay | Scheduled/reusable workflows; model re-runs | Frozen recipes, cached replay, drift detection |
| Local/sovereign | Microsoft cloud/tenant | Cloud by default | Desktop, cloud, private cloud, on-prem; local model |
| Multi-client firms | Limited | Not designed for it | Client/entity workspaces, firm recipes |

**Plain version:** Copilot and Cowork are excellent assistants. They draft, summarise, search, and increasingly do finance-shaped tasks. Yoraito is the one that **does the work in the systems of record and proves it**, across systems, and can run the same recipe next month.

We do not win by being a better chatbot. We win when the user needs the reconciliation, the journal, the evidence, and the repeatable close.

---

### 3.2 Will the installer download a model?

Yes. The accountant should not install Ollama or pick a model file.

First run:

1. “Keep my files on this computer, or use the cloud?”
2. We check the machine and recommend **Essential** (most laptops), **Professional** (16 GB+), or **Power** (large workstation).
3. It downloads the model with a progress bar, verifies it, and starts it.
4. It runs a 30-second test: summarise an email, read an invoice, make one tool call.
5. Done. They can switch to cloud later in Settings → AI.

No terminal, no model names, no Python. For restricted firms, an offline installer or USB import.

Details: `LOCAL-MODEL-INSTALL.md`.

---

## 4. Two ways to make a recipe — both at once

We will build both tracks in the same slice, separately, producing the **same flow file**.

| Track | How it works | Who it is for |
|---|---|---|
| **Record** | Do the task once with the agent; it records the steps; “Save as recipe” | Most accountants |
| **Author** | Build or edit a flow visually or as JSON | Power users, firm templates |

Rules:

- Both produce one format (`flow.json`) and one runner.
- A recorded flow can be opened and edited; an authored flow can be run and recorded.
- Tests prove both produce the same steps for the same task.
- Neither is “phase 2”; they ship together.

---

### 4.1 Will a saved recipe run next month with new data?

Yes. A recipe is a form with blanks, not a recording of one file.

- The recipe declares **input slots**: bank statement, general ledger, period, entity.
- Next month, the user (or a schedule) binds the new files to those slots.
- We compute fingerprints and compare the shape.
  - Same shape + same approved method → **cached replay** (no model call).
  - Same shape + new data → **plan replay** (same steps, new numbers).
  - Changed shape → **pause**, show the difference, ask one question, save the answer.
- The answer becomes part of the recipe's input contract for that client, versioned.
- Old runs stay tied to the old version; a new version is explicit.

So: “HDFC monthly rec” is not tied to `HDFC-Sep.xlsx`; it is tied to *a bank statement with these concepts and this client's mapping*.

### 4.2 What if the data shape is different or unknown?

We never silently guess. The flow is:

1. **Detect** — file type, sheets, header row, column types, row count.
2. **Profile** — sample values, blanks, duplicates, totals, date formats.
3. **Classify** — bank statement, GL, trial balance, AP/AR ledger, payroll, document.
4. **Map** — headers to concepts (date, description, debit, credit, balance, account code) using rules + fuzzy matching + embeddings + LLM.
5. **Score** — confidence per column; low confidence is highlighted.
6. **Preview** — show the parsed table and the proposed mapping to the user.
7. **Confirm** — one inline question; the answer is stored per client.
8. **Validate** — debits = credits, totals match, no duplicate rows, period in range.
9. **Quarantine** — unknown or broken files sit in a “needs mapping” queue; nothing is posted.

When next month's file changes (renamed column, new sheet, different bank layout, extra currency), we show a **diff** and ask only about the changed part. The new mapping is versioned. The recipe pauses rather than producing a plausible wrong number.

For unstructured documents, the same idea with page anchors and confidence. For APIs, the connector keeps the raw payload and maps into the finance view; unknown fields are preserved, not dropped.

---

## 5. The audit rail is more than a recording

A recording shows what happened. An audit rail must prove **how a number was produced**.

For every calculation, store:

| Item | Example |
|---|---|
| Source | `HDFC-Sep.xlsx`, sheet `Statement`, rows 14–88 |
| Formula or method | `SUM(F14:F88)` or `bank_rec.match_v3` |
| Inputs | cell values + hashes |
| Engine | built-in workbook, LibreOffice 7.x, Excel 16.x, Graph |
| Result | `1,240,500.00` |
| Recalculated result | `1,240,500.00` |
| Match? | yes / no / tolerance exceeded |
| Steps | tool name, SQL hash, row counts |
| Review | who checked, when, tie-out status |
| Evidence | workbook version hash, PDF render, screenshot |

**Excel linking** is cell-level, not just file-level:

- workbook hash + sheet + cell/range + formula + cached value + recalculated value.
- A new workbook version supersedes the old one; both are kept.
- Click a number → see the cells and formula behind it.
- Recalculate → compare → flag “stale formula” or “changed input.”

### Office engines — user configurable

| Engine | Use | Notes |
|---|---|---|
| **Built-in workbook** (`packages/workbook`) | Read/write cells, formulas, styles | Does **not** recalculate formulas by itself |
| **LibreOffice headless** | Recalculate, render PDF, convert formats | Runs in a sandbox; pin the version; MPL/LGPL notices |
| **Local Microsoft Office** | Desktop agent uses installed Office | COM on Windows / AppleScript on macOS; user’s licence; not for server |
| **Microsoft Graph / Office Scripts** | Cloud read/write where tenant allows | Not a general server-side Office runtime |

Default: built-in for reading/writing, LibreOffice headless for recalculation in the cloud, local Office if installed on desktop. The user can switch per workspace. Never rely on screen automation for a critical calculation; it is a fallback with evidence.

---

## 6. What a “vertical slice” means

Most builds are horizontal: all database, then all backend, then all screens. Nothing works until the end.

A vertical slice is one complete counter in a shop: one screen → one action → one result → one proof. You can show it to a real person, then add the next counter.

Each slice below:

- ends with a Playwright-recorded demo (see 6.1),
- is usable on its own,
- adds to the previous one,
- has a **before/after number** and a **screen** where you see the improvement.

---

### 6.1 Demo recording after every slice (Playwright)

Yes, this is possible. Every slice ends with a **recorded demo**, not a manual walkthrough.

- A Playwright test drives the real app with deterministic fixtures.
- It records video, screenshots, and a trace.
- Output goes to `docs/demos/slice-N/` (video + stills + a one-page script).
- It runs in CI, so a broken demo is a failed build.
- For the Electron shell, use Playwright Electron or the headless web build; for native-only steps, use OpenWork’s CDP/world harness.
- Acceptance: 60–120 seconds, no manual clicks, clean data, before/after metric on screen, captions for the narrative.

This gives us a sales asset, a regression test, and a repeatable way to show progress after every slice.

---

## 7. The slices

### Slice 1 — Brand and shell (the first slice)

**At the end you can:** open the product and it looks like **our** product — name, logo, colours, type, icons, empty states, installer.

| | |
|---|---|
| What we build | Brand name/wordmark/logo/favicon/app icons; colour tokens; fonts; core components; chat shell; About/licences |
| What we reuse | OpenWork shell, chat, sidebar, settings; Yoraito `DESIGN.md` |
| What you see | The app, installer, and login screen in our brand |
| Before | Default OpenWork/Geist look |
| After | Navy/gold/cream Yoraito system: Inter for text, IBM Plex Mono for every amount, accounting components |
| Number we track | Brand checklist complete; 0 raw hex; contrast/focus checks pass |
| Demo | Side-by-side before/after; 200% zoom; greyscale print of a table |
| Done | Unit + e2e tests; scenario factory; Playwright video/screenshots/trace; capability check; local commit |

Details in §9.

---

### Slice 2 — Prove a number in a spreadsheet

**At the end you can:** open an Excel file in chat, click a computed number, and see the cells, formula, cached value, recalculated value, and a receipt.

| | |
|---|---|
| What we build | Cell-level provenance; calculation receipt; workbook version hash; recalc + compare; Office engine switch |
| What we reuse | `packages/workbook` for read/write; LibreOffice/local Office for recalc; OpenWork files |
| What you see | A **number card**: source cells, formula, result, recalc result, pass/fail, receipt |
| Before | “Trust the spreadsheet”; no idea which cell or formula produced a figure |
| After | Every material figure has a cell-level receipt; stale formulas flagged |
| Number we track | % of figures with cell-level proof; recalc mismatches; time to explain a number |
| Demo | Click a total → see `SUM(F14:F88)`; change a cell → recalc → show the diff and the receipt |

---

### Slice 3 — Reconcile a bank account

**At the end you can:** drop in a bank statement and a GL, ask the agent to reconcile, and get a result where every number is traceable.

| | |
|---|---|
| What we build | Bank rec flow; matching; exceptions; evidence; uses Slice 2 receipts |
| What we reuse | OpenWork chat + files + headless agent; FinAdvantage SQL-replay idea |
| What you see | A **run card**: matches, exceptions, evidence, “show your work” |
| Before | 20–50 hours a month; spreadsheet with no trail |
| After | 90%+ auto-match; first result under 10 minutes; every number traceable |
| Number we track | Auto-match %, exception count, time to first result, evidence coverage |
| Demo | Run twice with the same files → identical fingerprints; change one file → visible diff |

---

### Pilot stage — FinAdvantage local deployment (between Slice 3 and Slice 4)

**At the end you can:** give the FinAdvantage team an installable build they can run on their own machines, with their own data or a demo tenant, without giving us production access.

| | |
|---|---|
| What we build | macOS/Windows installer; local server; local model or BYO key; demo tenant; file drop/watch folder; browser “watch me” mode; feedback form; local audit export |
| What we reuse | OpenWork desktop, local model providers, browser/computer-use, demonstration recorder, audit ledger |
| What you see | An installed Yoraito workspace with five guided tasks and a feedback button |
| Before | A planning repo and a cloud demo |
| After | The team can install it, use it on their own machine, and show us what breaks |
| Number we track | Install success, task completion, time saved, trust score, blockers |

**If they cannot give ERP/CRP access:** they show the work in the browser. The agent watches the shared tab/window, records the steps, reads what is visible, and builds a **draft recipe**. No credentials are stored. The user confirms before any action. If they prefer, they export a file and drop it in a watched folder, or upload a PDF/CSV.

**If they can give sandbox access:** QBO/Xero sandbox, Microsoft 365 test tenant, sample bank files. Production writes remain off.

This is a read-only pilot; write-back comes in Slice 4. The pilot is repeated after Slice 5 with recipes and write-back.

---

### Slice 3.5 — Finance analysis and the ask-first copilot (built)

**At the end you can:** ask a finance question in plain English and get a deterministic answer with the tool, inputs, result, and a local explanation.

| | |
|---|---|
| What we build | Analysis pack (ratios, CCC, QoE, valuation, concentration, synergy, trend); QuickBooks read; ask-first copilot surface; visible tool/result/hash; MLX explain |
| What we reuse | `financeTools` registry, Zod schemas, local model client, Yoraito evidence components |
| What you see | One question box, suggestion chips, a result card, the exact tool name, raw result, and “Explain with local model” |
| Before | The user opens a spreadsheet and rebuilds the model; no tool path; no evidence |
| After | “What is our CCC?” → `finance.analysis.working_capital` → DSO/DIO/DPO/CCC → hash → explanation |
| Number we track | Questions answerable without a spreadsheet; tool-path visibility; time to answer |
| Demo | `openwork/docs/yoraito/copilot/` (working capital, valuation, concentration) |
| Done | Router tests, preview test, Playwright demo, tool registry tests, typecheck |

This is a **surface over the registry**, not a second agent. The next step is to move the same router into the main OpenWork chat and make the evidence card the default answer format.

---

### Slice 4 — Approve and post a journal

**At the end you can:** review proposed journal entries, approve them, post to QuickBooks/Xero, and see a receipt.

| | |
|---|---|
| What we build | Approval tied to the exact action; write → read-back → compare; reversal |
| What we reuse | OpenWork approvals; FinAdvantage write-approval/read-back mechanics |
| What you see | An **approval card**: debit/credit lines, evidence, “Approve and post” |
| Before | Rekeying entries; no proof the ERP accepted them |
| After | Zero duplicate posts; 100% receipts verified; reversals linked |
| Number we track | Write accuracy, duplicate posts, reversal rate, approval time |
| Demo | Approve, post, verify receipt; retry → no duplicate; change amount → new approval |

---

### Slice 5 — Save and author recipes

**At the end you can:** save a run as a recipe, or build one in the editor, and run it next month on new files.

| | |
|---|---|
| What we build | **Track A:** record from chat/browser. **Track B:** visual/JSON editor. Both to one format; freeze; schedule; replay |
| What we reuse | OpenWork skills, automations, demonstration recorder; FinAdvantage frozen-plan + SQL-cache ideas |
| What you see | A **recipe card**: steps, version, last run, next run, replay status |
| Before | Every month starts from scratch; model cost repeats; method drifts |
| After | 70%+ of repeated steps replay without a model; same method every month |
| Number we track | Replay hit rate, model cost per close, time to close, method drift |
| Demo | Record a bank rec; freeze; run October, then November; show same steps, new data |

Both tracks ship together. A recorded flow can be edited; an authored flow can be run and recorded.

---

### Slice 6 — Use a website when there is no API

**At the end you can:** record a bank-portal download once, then replay it next month with approval and a recording as evidence.

| | |
|---|---|
| What we build | Browser recording → recipe step; URL allowlist; screencast evidence |
| What we reuse | OpenWork browser, computer-use, demonstration recorder |
| What you see | A **browser run card**: pages, actions, recording, approval |
| Before | Manual portal downloads; no record |
| After | One portal automated end-to-end; evidence attached |
| Number we track | Manual steps removed, portal coverage, evidence completeness |
| Demo | Record once; replay; show the recording and the downloaded file |

---

### Slice 7 — Many clients and an audit pack

**At the end you can:** run recipes for many clients, see what needs attention, and export a proof pack an auditor can verify offline.

| | |
|---|---|
| What we build | Client workspaces, policies, auditor read-only view, export + verify |
| What we reuse | OpenWork workspaces; FinAdvantage chained audit; Yoraito four-eyes |
| What you see | A **client list** and an **audit pack** |
| Before | Binders by hand; auditor trusts screenshots |
| After | One-click pack; chain verifies offline; clients isolated |
| Number we track | Clients per person, audit-prep hours, verification failures, findings |
| Demo | Export a pack; verify on a laptop with no network; open the binder |

---

## 8. The slice map

| Slice | User outcome | Screen | Proof | Main number |
|---|---|---|---|---|
| 1 | It looks like our product | Branded shell | Checklist + screenshots | Brand consistency |
| 2 | Prove a spreadsheet number | Number card | Recalc and compare | Provenance coverage |
| 3 | Reconcile a bank account | Run card | Two runs, same fingerprints | Auto-match % |
| 3.5 | Ask a finance question | Copilot result card | Visible tool + result hash | Questions without a spreadsheet |
| 4 | Post an approved journal | Approval card | Retry does not duplicate | Write accuracy |
| 5 | Reuse last month’s method | Recipe card | Same steps, new data | Replay hit rate |
| 6 | Use a website safely | Browser run card | Record once, replay | Manual steps removed |
| 7 | Serve many clients + audit | Client list + pack | Offline verification | Audit-prep hours |

---

## 9. Design system: Yoraito `DESIGN.md`, applied to OpenWork

We will use `docs/DESIGN.md` from the supa-manager/Yoraito repo.

### Colours

- Navy `#0b1e3d` for text and dark surfaces.
- Brass gold `#c9a24b` as a sparing accent; `#92701f` for gold text on light.
- Cream/paper backgrounds; green for complete; rust for blocked/failed.

### Type

- **Inter** for text.
- **IBM Plex Mono, tabular, right-aligned for every amount.** Non-negotiable.
- 28/36 page title, 14/21 body, 13/19 table, 11/16 uppercase labels.

### Components

Status pill · money `(1,240.00)` · evidence chip · provenance line · health cell · reconciling-item row · flux row.

### Screen rules

Exception-first · every number clickable · period/cutoff/entity always visible · preparer vs reviewer distinct · trail inline · empty states teach · density is a user control.

### How we apply it in OpenWork

1. **Tokens** — replace semantic colours in `apps/app/src/styles/colors.css` and `tailwind-theme.css`; keep Radix scales for primitives.
2. **Fonts** — remove Geist; add Inter + IBM Plex Mono in `apps/app/src/app/index.css` and `package.json`.
3. **Numbers** — add a global `.amount` class (Plex Mono, tabular, right-aligned).
4. **Components** — add the seven accounting components under `apps/app/src/components/ui`.
5. **Charts** — six ordered colours (ink, gold, green, rust, body, slate) that survive greyscale.
6. **Behaviour** — keep OpenWork’s `DESIGN.md` interaction rules. Conflict rule: **Yoraito wins on colour/type; OpenWork wins on behaviour.**
7. **Brand plumbing** — app name, icons, favicon, splash, installer, update feed. Use a `packages/brand` config so the name is not hard-coded.
8. **Acceptance** — no raw hex; every amount uses `.amount`; icon + text + colour for status; keyboard/focus; 200% zoom; greyscale.

---

## 10. Delivery order v3

The original v2 timeline is historical. The order now follows user value, not module count.

| Stage | What you can show | Status |
|---|---|---|
| 1. Brand and shell | Branded app | **Done** |
| 2. Calculation audit | Click a number, see formula/recalc/receipt | **Done** |
| 3. Bank reconciliation | Real reconciliation with exceptions | **Done** |
| 3.5. Analysis + copilot | Ask a finance question, see the tool and result | **Done (demo surface)** |
| Pilot | Installed read-only workspace, five tasks, feedback | **Done (bundle)** |
| 4. Chat integration | The P0 copilot router and evidence card inside OpenWork chat | **Next** |
| 5. Journal write path | Propose → approve → post → read-back → reversal | Then |
| 6. Recipes | Record + author; replay next month | Then |
| 7. Documents/email | AP/AR extraction, chase, draft replies | Then |
| 8. Browser + audit pack | Portal recording; offline-verifiable pack | Then |
| 9. Multi-client | Firm workspaces, permissions, marketplace | Later |

Small team (2–3 engineers + domain accountant): ~5 months after P0. Solo: 8–10 months. Do not skip evidence or the pilot.

---

## 11. What we will not build

- A traditional dashboard SaaS with module grids.
- A new general ledger.
- A second agent runtime.
- A second design system.
- Fully autonomous posting without approval.
- Per-seat pricing.
- Office screen automation as the primary calculation engine.

---

## 12. Current sprint (next 10 working days)

| Day | Outcome |
|---|---|
| 1 | Move the copilot router into OpenWork chat as a finance intent; keep the demo page as a fallback |
| 2 | Add the evidence card to chat answers: tool, inputs, result hash, period/entity, raw result |
| 3–4 | Xero read connector + bank statement PDF/CSV ingest; typed failures and fake-server tests |
| 5 | First-run “connect or drop files” flow; local model status in the same panel |
| 6–7 | Journal propose → approve → post → read-back using the trust rail; duplicate-post test |
| 8 | Receipt + reversal; evidence export |
| 9 | Recipe freeze for one analysis + one bank rec; cached replay test |
| 10 | Playwright demo: ask, connect, reconcile, approve, export — plus capability check |

---

## 13. What I need from you

1. **QuickBooks sandbox** — a sandbox realm and OAuth app so the read connector can be tested against real data, then a write path against the same realm.
2. **First design partner** — one firm/client whose real or sanitized month-end we can use for the pilot and the journal write demo.
3. **A real bank-statement sample set** — two consecutive months, one known layout, so the parser and recipe replay can be measured.

Everything else proceeds on the defaults in this plan.
