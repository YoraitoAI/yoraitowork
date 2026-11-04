# Capture-to-Flow Plan

## Implementation status

- Capture data model, session tool capture, redaction, and unsupported-tool reporting: **built**
- Capture-to-flow conversion with validated drafts: **built**
- Workbench session capture UI and parameter JSON fields: **built**
- Internal `finance.flow.capture`, `finance.flow.capture_session`, and `finance.operation.run` surfaces: **built**
- Capture source metadata in flow manifests: **built**
- Finance-operation, native CSV/TSV/XLSX read, and text artifact write adapters: **built**
- Browser capture: **built** for open/navigate/observe/act with accessible targets, screenshots, and unsupported action reporting
- SQL: local snapshot/Parquet/DuckDB layer is the next remediation; external database connectors removed
- Automatic input suggestions: **built** for paths, URLs, dates, and entities
- Shell capture/replay: **built** with approval-gated `shell.run`
- Computer programs: **built** with `computer.program`, a required computer-session input, and approval
- Element-level computer actions: **built** for open, observe, semantic press/set_value/key, and coordinate/type/move/scroll/drag/wait through approved programs
- Human handoffs: **built** as approval-gated `human.step`
- Reference client: synthetic two-month revenue fixture and replay test
- Packaged capture bridge test: **built**
- Automatic value promotion/parameter suggestions: **not built; manual input slots and bindings are available**

## Purpose

Close the gap between what the agent can do in OpenWork and what Yoraito can
replay, audit, and reuse as a frozen finance flow.

The product target is:

> An agent performs a real task in the user's actual system; Yoraito captures
> the supported steps; the user parameterizes the inputs; the result is frozen
> as a versioned flow; the same flow runs next period with a new evidence pack.

This is not an accounting-schema project. No fixed chart of accounts, tax
engine, period model, or ERP schema is required.

## What is already built

| Area | Current state |
|---|---|
| Flow engine | `FlowDefinition`, typed operations, DAG runner, freeze/versioning, run state, cached replay, drift pauses |
| Evidence | Step receipts, input/output hashes, run manifests, cell evidence, approvals, hash-chained ledger, JSON/ZIP/PDF evidence |
| Approvals | Payload-bound approvals, reviewer role, HMAC decision signature, signature verification |
| Authoring | Chat handoff, model-authored JSON drafts, local-model draft UI, workbench draft/validate/freeze |
| Browser | Browser demonstration recorder, demonstration-to-flow converter, CDP replay, screenshots |
| Connectors | QBO, Gusto, Plaid, Avalara, Google, Microsoft; OS credential store; OAuth; health checks |
| Clients | Per-client storage, credentials, schedules, active-client symlink, packaged isolation |
| Local model | Compact MLX flow drafting, thinking disabled, schema validation |
| Packaging | Ad-hoc DMG/ZIP, release manifest, optional Developer ID/notary hooks |

## The exact wiring gap

### 1. `recordFlow` is not connected to anything

`apps/app/src/finance/flows/recorder.ts` exports `recordFlow()` and defines
`RecordFlowInput` with `calls` and explicit `bindings`. Its only current caller
is `apps/app/tests/finance-flow-recorder.test.ts`.

There is no production path that:

- reads a completed session;
- extracts tool calls;
- maps them to finance operations;
- creates input slots;
- saves a draft;
- opens the workbench.

### 2. Session tool calls are available but not captured

OpenCode SDK `ToolPart` exposes:

- `tool`
- `callID`
- `state.status`
- `state.input`
- `state.output` when completed
- `state.time.start/end`

The app already reads sessions through
`opencodeClient.session.messages(...)` and already converts tool parts for UI in
`apps/app/src/react-app/domains/session/sync/parse-tool-parts.ts`.

No finance capture service consumes those parts.

### 3. There is no capture IPC or command

`apps/desktop/electron/finance-workbench.mjs` exposes flow list/draft/freeze/run
and related calls. It has no `financeFlowCapture` command.

`apps/app/src/react-app/domains/finance-flows/finance-flows-page.tsx` has manual
JSON paste, local-model draft, and browser demonstration. It has no "capture
this conversation/run" control.

### 4. The finance MCP surface is not a recording surface

The default `flow-analysis` surface exposes flow and analysis tools. It does not
expose table/SQL/artifact operations to the agent.

That means an agent working in chat cannot directly emit the data-operation
sequence that `recordFlow` needs. Today it either:

- drafts a flow JSON manually, or
- performs work with native OpenWork tools that have no finance-flow adapter.

This is the central architectural gap.

### 5. Native OpenWork tools have no flow operation mapping

OpenWork can already use browser, computer, files, terminal, and MCP tools.
Those calls appear as `ToolPart`s. There is no adapter that maps them to:

- `table.read`
- `artifact.write`
- `browser.run`
- `computer.run`
- connector operations
- SQL operations

`browser.run` is a separate Yoraito CDP replay path. It is not a capture of
OpenWork's own browser task calls, and there is no general computer-use flow
operation.

### 6. SQL is auditable but not connected

`query.sql` runs only against named in-memory tables. It is safe and
deterministic, but it is not a connection to the user's database or warehouse.
There is no schema snapshot or contract at the SQL boundary.

### 7. Parameterization is manual

`recordFlow` supports explicit `bindings`, but there is no UI or agent flow to
decide which captured values become `{{inputs.*}}` and which are constants.

### 8. Exploratory work is not evidence

Chat work is not written into the flow ledger unless it runs through a flow.
That is correct by design, but it means capture must produce a draft and the
user must freeze it before the work becomes repeatable evidence.

## Target architecture

```text
OpenWork session
  -> completed ToolPart stream
  -> capture policy and redaction
  -> operation adapters
  -> CapturedRun { calls, outputs, hashes, source IDs }
  -> parameterization (input slots + bindings)
  -> recordFlow()
  -> FlowDefinition draft
  -> workbench review
  -> freeze
  -> run with evidence
```

The capture layer is the missing bridge. The flow engine does not need to be
rewritten.

## Capture data model

Add `apps/app/src/finance/capture/types.ts`:

```ts
type CapturedToolCall = {
  callId: string;
  tool: string;
  finOperation?: string;
  status: "completed" | "unsupported" | "failed";
  input: JsonValue;
  output?: JsonValue;
  inputHash: string;
  outputHash?: string;
  startedAt?: string;
  finishedAt?: string;
  source: {
    sessionId: string;
    messageId: string;
    partId: string;
  };
};

type CaptureDraft = {
  sourceSessionId: string;
  sourceMessageIds: string[];
  calls: CapturedToolCall[];
  unsupported: Array<{ callId: string; tool: string; reason: string }>;
  warnings: string[];
};
```

Captured calls are evidence. They are not the flow yet.

## Phase 1: Capture service and reverse tool mapping

### Steps

1. Add a reverse projection helper.
   - The MCP server projects `finance.flow.draft` to
     `finance_flow_draft`.
   - Add a shared `financeToolName(projectedName)` helper that maps projected
     names back through the registry rather than guessing.
   - Put it beside the MCP projection logic in
     `apps/app/src/finance/mcp/server.ts` and export it.

2. Add `apps/app/src/finance/capture/session-capture.ts`.
   - Input: OpenCode messages, selected message range, active client ID.
   - Filter `part.type === "tool"`.
   - Include only `state.status === "completed"`.
   - Preserve message and part order.
   - Hash input and output with canonical JSON.
   - Capture source IDs.
   - Redact known secret fields (`password`, `token`, `secret`, `authorization`,
     `refresh_token`, connector credentials) before storage.
   - Never capture raw browser cookies or keychain values.

3. Add `apps/app/src/finance/capture/adapters.ts`.
   - Finance MCP tool -> internal operation through the reverse map.
   - Refuse control operations that are not data steps:
     `finance.flow.draft`, `freeze`, `run`, `approve`, `resume`, `evidence`.
   - Unknown tool -> `unsupported` with a reason; never silently drop it.
   - Initial native adapters:
     - read -> `table.read` only for CSV/TSV/XLSX text with explicit format;
     - write -> `artifact.write` only for text/base64 artifacts;
     - browser task -> `unsupported` until the browser adapter lands;
     - computer use -> `unsupported` until the computer adapter lands;
     - bash -> `unsupported` until a pinned script operation is approved.
   - Later phases add browser/computer/connector adapters.

4. Add tests:
   - completed calls in order;
   - failed/running calls ignored;
   - source IDs retained;
   - secrets redacted;
   - unsupported tools reported;
   - stable hashes.

### Exit criteria

- A completed session object can produce a deterministic `CaptureDraft`.
- No secrets appear in the draft.
- Unsupported tools are visible and block freeze.

## Phase 2: Capture to flow and IPC

### Steps

1. Add `apps/app/src/finance/capture/to-flow.ts`.
   - Convert `CaptureDraft` to `RecordFlowInput`.
   - Start with explicit user bindings; do not guess.
   - Use stable step IDs derived from call IDs, with deterministic collision
     handling.
   - Preserve `source` metadata outside the flow definition or in a separate
     capture sidecar file.

2. Add a workbench bridge command:
   - `financeFlowCapture(input)` in
     `apps/desktop/electron/finance-workbench.mjs`.
   - It calls a new internal tool `finance.flow.capture` or calls
     `recordFlow` in main? Prefer an internal sidecar tool for validation and
     consistent persistence.
   - Output: saved draft and validation errors.

3. Add `finance.flow.capture` as an internal flow/agent tool.
   - Input: capture draft plus input slot definitions and bindings.
   - Output: `FlowDefinition`, errors, hash.
   - Save through the existing draft store only after validation.

4. Add UI:
   - In the session surface, add a "Capture as flow" action on a completed
     assistant turn with completed tool calls.
   - Open a review panel: captured steps, unsupported steps, source links.
   - Send the selected calls to the bridge; render the draft in the existing
     workbench flow editor.
   - Keep the workbench as the only freeze/edit surface.

5. Tests:
   - renderer bridge call;
   - capture draft -> saved flow;
   - freeze blocked on unsupported steps;
   - workbench opens the captured draft.

### Exit criteria

- User can capture a completed chat run and see a flow draft in the workbench.
- Unsupported actions are explicit, not silently skipped.

## Phase 3: Parameterization

### Steps

1. Add a value classifier:
   - file paths;
   - URLs;
   - dates and periods;
   - currency amounts;
   - table/column names;
   - entity/client IDs;
   - free text.
2. UI to promote a captured value to an input slot:
   - name, label, required, type;
   - preview replacement `{{inputs.slot}}`;
   - reject secret-bearing values.
3. Add binding preview using existing `recordFlow` bindings.
4. Store input source metadata for audit:
   - captured value hash;
   - binding path;
   - user confirmation.
5. Tests:
   - one value bound to multiple steps;
   - constant vs input;
   - replayed flow with changed input;
   - missing required input pauses.

### Exit criteria

- A captured run becomes a flow that runs next period with new file paths,
   dates, entity IDs, and amounts without editing JSON.

## Phase 4: Browser and computer adapters

### Steps

1. Decide the browser contract.
   - Preferred: a `browser.actions` operation that replays browser task actions
     against the OpenWork built-in browser.
   - Keep the existing demonstration-to-flow path for user-recorded browser
     tasks.
2. Add a browser action schema:
   - navigate, click, fill, select, extract, wait;
   - target descriptors;
   - allowed origins;
   - screenshot policy.
3. Map OpenWork browser tool calls to browser actions.
   - Unsupported browser operations (downloads, file uploads, cross-origin
     popups) must be explicit.
4. Add a computer-use operation only after defining deterministic boundaries:
   - screenshots;
   - accessibility targets;
   - coordinate fallback;
   - approval before coordinate actions;
   - no hidden clipboard or credential capture.
5. Replay tests on a local fixture page.
6. Add drift/repair:
   - selector miss -> pause with candidates;
   - approval required before repair;
   - never silently click a different target.

### Exit criteria

- A browser task can be captured and replayed with screenshots.
- Computer actions are either deterministic and approved, or explicitly
   unsupported.
- Selector drift pauses; it never auto-heals silently.

## Phase 5: Native file, shell, SQL, and connector adapters

### Steps

1. File adapters:
   - read -> `table.read`, `document.extract`, or artifact read;
   - write -> `artifact.write`;
   - keep binary base64 bounded.
2. Shell:
   - do not capture arbitrary `bash` as a flow.
   - add a pinned `script.run` operation only if a script artifact is hashed and
     approved;
   - otherwise mark unsupported.
3. SQL:
   - add a read-only database connector with schema snapshot and contract;
   - bind query to connection, query text, schema hash, and parameter values;
   - no arbitrary write SQL.
4. Connectors:
   - map connector tool calls to connector operations;
   - keep writes approval-gated and read-back verified.
5. Tests for each adapter, including replay with changed inputs.

### Exit criteria

- Supported native actions become flow steps with receipts.
- Unsupported actions are visible exceptions.

## Phase 6: Capture evidence and replay comparison

### Steps

1. Add capture metadata to the run manifest:
   - source session ID;
   - source message/part IDs;
   - source call hashes;
   - capture version.
2. On first replay, compare:
   - step order;
   - operation names;
   - output hashes;
   - row counts;
   - artifact hashes.
3. Persist a `capture-replay.json` evidence file.
4. Add UI: captured source, replay differences, and unsupported actions.
5. Tests: reproducible, drifted, and tampered captures.

### Exit criteria

- An auditor can see that a flow came from a real run and whether replay
   matched it.

## Phase 7: Guardrails

### Rules

- The model may explore freely.
- Only a frozen flow is repeatable.
- A flow cannot contain an unsupported step.
- No captured secret is persisted.
- No captured write can run without approval.
- No repair is automatic.
- No client-specific operation is added; adapters and flow data carry
  semantics.

### Failure behavior

- Unsupported tool: block freeze with a named reason.
- Missing input: pause.
- Schema drift: pause.
- Selector drift: pause with candidates.
- Write without approval: block.
- Capture with a secret: redact and warn.

## Phase 8: Validation

1. Unit tests for capture, adapters, bindings, redaction, and unsupported tools.
2. Integration test: completed session -> draft -> freeze -> replay -> evidence.
3. Packaged Playwright test with a fake session or a fake model producing tool
   calls.
4. Real pilot: one real close in a real system, captured from chat, replayed on
   the next period.
5. Security review of capture redaction and connector credential handling.

## Concrete first sprint

Ship only this slice first:

1. Reverse finance tool-name mapping.
2. `CaptureDraft` + session capture service.
3. Finance MCP capture adapter and unsupported-tool reporting.
4. `financeFlowCapture` bridge and a "Capture as flow" session action.
5. Workbench review of the captured draft.
6. Unit + component tests.
7. One fake-session-to-flow Playwright test.

Do not start with computer use, shell capture, or universal accounting schema.
The first proof is:

> A completed chat run using finance tools becomes a frozen flow and replays
> with a changed input and a matching evidence receipt.
