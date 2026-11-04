# AGENTS.md — Yoraito Product Vision and Working Rules

This file governs any agent working in this workspace. Read it before changing code or plans.

## Product vision

**Yoraito is the finance team's agent workspace.**

It is not a close-only tool, not a new general ledger, and not a dashboard suite. Close is the **first pack**; the platform covers what a controller, CFO, treasury, FP&A, AP/AR, tax, and audit team does on top of whatever ERP they already use.

It is built on **OpenWork**. The product layer adds:

- a finance data model (entities, periods, accounts, transactions, documents, email);
- a trust rail (recipes, runs, approvals, calculation receipts, hash-chained ledger, evidence);
- finance connectors (QBO, Xero, NetSuite, Sage, Zoho, Tally, banks, Microsoft 365, Drive);
- finance skills and domain packs;
- the Yoraito brand and design system;
- a one-click local-model installer.

The agent works in chat, on files, in the browser, in email, and in the ledger. Every number has a receipt. Every action is repeatable or explicitly exploratory.

## Non-negotiable: additive only

**Do not remove, disable, hide, or regress OpenWork capabilities.**

We are enhancing OpenWork, not replacing it. The following must keep working unless there is explicit written approval and a migration/deprecation plan:

- chat, sessions, message streaming, stop, revert, fork, archive;
- workspaces, files, file tree, artifacts, terminal;
- browser tabs, browser automation, computer use;
- skills, plugins, MCP servers, provider auth, model picker;
- automations and scheduled tasks;
- desktop app, web app, self-hosted server, CLI, remote clients;
- settings, permissions, approvals, audit, diagnostics, updater;
- every model/provider path, including local OpenAI-compatible endpoints.

### Change policy

| Need | Allowed action |
|---|---|
| Add a finance feature | Add a flow, skill, connector, route, or panel; add an operation only under the admission rule |
| Change a default | Put it behind a feature flag; keep the old behavior available |
| Replace a UI surface | Add the new surface; keep the old route working until a deprecation is approved |
| Remove an OpenWork capability | **Forbidden by default.** Requires an ADR, written approval, migration, and a release note |
| Remove or hide a finance tool | Allowed only after its flow replacement is proven; keep a deprecation window and migration note |
| Conflict with upstream | Use an extension point, adapter, wrapper, or flag; do not delete core code |

If a change would remove a capability, stop and write an ADR first. “It is cleaner” is not a reason to remove a user-facing capability.

## Operations, flows, and runs

The unit of business automation is a **Flow**, not a tool.

- An **Operation** is a small reusable primitive with a typed input/output schema, a side-effect label, and tests. Examples: `table.read`, `table.map`, `query.sql`, `reconcile.match`, `workbook.write`, `journal.propose`.
- A **Flow** is a versioned process definition: input slots, steps, operation references, parameters, SQL, checks, approvals, and outputs. It is data, not code.
- A **Run** is one immutable execution of one flow version with one input snapshot, a manifest, step receipts, artifacts, and approvals.

A new client process must be a Flow. It must not be a new tool named after the client, phase, or deliverable.

### Hard rules

1. **No client-specific tools.** Reject `finance.elite.*`, `finance.close.revenue`, or any name derived from a process step. Client-specific semantics live in flow data: mappings, account patterns, SQL, rules, fixtures, and templates.
2. **Operation admission is narrow.** Add an operation only when it is reusable across at least two flows or it is a trust boundary (ledger write, connector, approval, evidence). An ADR is required.
3. **The model authors; the runner executes.** The model may draft a flow, propose SQL, or explain a result. It must not generate SQL or change a frozen flow during a production run.
4. **Flows are frozen by hash.** Any change to a step, parameter, mapping, SQL, or gate creates a new version. Runs pin the version.
5. **Every step has a receipt.** Input hash, operation version, parameter hash, output hash, row counts, checks, and timestamp.
6. **Writes go through the trust rail.** Propose → approve by a second actor → commit → read-back → receipt. Approval is bound to the exact payload hash and to the ancestor review step.
7. **No silent drift.** A changed schema, renamed column, missing input, or failed gate pauses the run.
8. **The model-facing surface is small.** Expose flow, run, evidence, and boundary tools, not the entire operation catalog. Internal operations are called by the runner.
9. **Exploratory work is labelled exploratory.** Chat can use OpenWork files/terminal/browser; it cannot claim repeatable or audited output until frozen into a flow.
10. **The flow engine is generic.** Accounting semantics belong in operations, SQL, checks, mappings, and flow definitions. They do not belong in page components or client-specific branches.

### Current transitional state

The process tools were deleted, not merely hidden. The model-facing surface is flow and analysis (18 tools by default (flow + analysis); 54 in the full profile); journal, QBO, email, and Drive are trust-boundary operations called by flows or the UI. The registry now carries `exposure: "flow" | "agent" | "internal"`, and generic operations default to internal. The first flow engine slice is built: table/workbook/artifact/SQL/document operations, flow freeze/store/run, topological DAG scheduling, persistent approvals and run states, approval pause/resume, step receipts, drift pauses, a hash-chained run ledger, and `finance.flow.*`. Legacy process-shaped tools are now internal operations; the MCP surface is flow, analysis, and trust-boundary tools. Do not add to the domain registry; add a flow instead.

See `FLOW-ENGINE-PLAN.md` for the implementation plan, operation catalog, flow schema, migration, and Elite pilot. See `OPENWORK-AGENT-NATIVE-ACCOUNTING.md` for the long-form repeatability and trust architecture.

## Evidence and decision rules

- **No free numbers.** A number in an output must be bound to a query/step result. The model may write prose, not figures.
- **Contracts before execution.** A flow input has a schema/contract; a changed column or type pauses the run.
- **Decisions are data.** Fuzzy matches, categories, and judgment calls are stored with who/what/when; replay applies the stored decision before asking the model or a human.
- **Every run has an evidence pack.** Manifest, input hashes, SQL/operation hashes, row counts, checks, decisions, approvals, artifacts, and ledger events.
- **Repair is versioned.** A patch to a contract or SQL is a new draft; it must reproduce the prior output before publication.
- **The engine is UI-independent.** Flow execution must remain usable from the sidecar/CLI without the React app.

## Trust rail rules

- Numbers come from deterministic code/SQL, not from the model.
- Every write is propose → approve → commit → receipt → verify.
- No silent writes; no silent cloud fallback; no silent deletion.
- Every recipe is versioned; every run references a version; every edit creates a new version.
- Every material number has a source, a calculation, a check, and an approval.
- Every slice ends with a Playwright-recorded demo and tests.

## UX rules

- Chat is home. Runs, artifacts, approvals, and evidence are first-class in chat.
- No module-grid SaaS dashboard as the product.
- Exception-first; every number clickable; period/cutoff/entity visible; preparer vs reviewer distinct.
- Use the Yoraito design system: navy/gold/cream, Inter + IBM Plex Mono, tabular right-aligned amounts.
- Accountants are non-technical: one-click local model, plain-language packs, no terminal.

## Engineering rules

- OpenWork is the base. Fork + `upstream` remote + weekly `sync/upstream` PR. Keep core edits minimal.
- Product code lives in a thin layer: `operations`, `flows`, `flow-runner`, `replay`, `ledger`, `approvals`, `gates`, `evidence`, `connectors`, `office`, `accounting-skills`. Start inside `apps/app/src/finance` and extract packages only when a second consumer exists.
- pnpm only. TypeScript. No `any` unless unavoidable.
- Every slice: unit tests + e2e + scenario factory + recorded demo + docs.
- Commit frequently and locally. Do not commit secrets or client data.
- Keep a capability regression check in CI (see `CAPABILITY-BASELINE.md`).
- Code is the source of truth; docs go stale. Verify before claiming.
- **Never copy, import, restore, or depend on `ee/` code.** The `ee/` tree has been removed from this fork. Den/OpenWork EE endpoints are not a product dependency.
- Model and connector licences: MIT or Apache-2.0 only; include notices and pin versions.
- Before changing an integration, write a base-code note: exact files, call path, licence boundary, auth/token source, read/write scopes, test double, and what will not be copied. No note, no edit.

## Definition of done (every slice)

1. Works end-to-end on the real app.
2. Unit tests and e2e tests pass.
3. Scenario factory covers the happy path and at least one failure/drift case.
4. Playwright demo recorded (video + screenshots + trace).
5. No OpenWork capability removed or regressed.
6. Docs updated; ADR if a decision changed.
7. Local commit with a clear message.

## Licensing boundary (hard rule)

OpenWork MIT core is the base. `ee/` is removed and must stay removed.

- No `ee/` imports, copies, submodules, vendored snippets, generated files, or endpoint calls.
- No Den/OpenWork Cloud connector as a required dependency.
- Drive, Gmail, Outlook, OneDrive, SharePoint, and calendars must come from our MIT connector layer or an audited MIT/Apache MCP server.
- Every bundled connector needs: licence, version/commit pin, scopes, token storage, destructive-action review, and fake-server tests.
- CI must fail if `ee/` exists or if source imports from it.

If an upstream sync brings `ee/` back, remove it before committing:

```bash
git sparse-checkout set --no-cone '/*' '!/ee/'
git rm -r --cached ee
```

## Current decisions

- Brand: **Yoraito**.
- Base: **OpenWork MIT core**; `ee/` removed.
- First pack: **Close**; first slice: **brand and shell**.
- Core unit: **Flow over shared Operations**, never one tool per process.
- First proof: a **user-authored flow in chat** over generic table/SQL/workbook/journal operations. Client scenarios are test fixtures, never shipped product flows.
- Runtime: user-configurable; desktop local default, cloud optional; local model one-click.
- Recipes/flows: record and author ship together; one `FlowDefinition` format.
- Model role: author, explain, handle exceptions; never runtime calculation or frozen-plan mutation.
- Model-facing surface: flow/run/evidence/approval plus trust-boundary actions; internal operations are not advertised.
- Audit: calculation receipts, cell-level Excel links, hash chain, run manifest.
- Office: built-in workbook, LibreOffice headless, local Office, Graph; user-configurable.
- Pilot: design partner local install, read-only first, browser “watch me” mode if no ERP/CRP access.
