# Flows UI Integration Plan

## Decision

Keep Flows as the global control page. Use OpenWork's existing right SidePanel for session-scoped run context and finance artifacts. Do not create a second navigation layer or a global Flows tab in the right panel.

```text
Global control page
  flows, schedules, snapshots, decisions, advanced setup

Session surface
  chat + selected run + workbook/PDF/evidence/browser
```

## Goals

- Align the Flows page with OpenWork's existing page, section, typography, surface, and spacing patterns.
- Open finance artifacts in the existing right-panel `ArtifactPanel` and browser tabs.
- Add a compact, session-scoped Run inspector in the right panel.
- Preserve every current Flows capability and the legacy layout behind the existing local flag.
- Raise a PR, test, and merge only after verification.

## Non-goals

- No global flow catalog in the right panel.
- No new client-specific tools or flows.
- No replacement of chat as home.
- No removal of the old Flows layout until parity is proven.

## Phases

### Phase 1 — visual alignment

- Add a shared Flows page shell using OpenWork page/header/section spacing and `dls` tokens.
- Replace nested card styling with flat rows, hairline dividers, and consistent controls.
- Keep all existing sections reachable.
- Keep the simple/legacy paths behind `financeFlowsSimple`.

Tests:
- existing Flows page tests;
- screenshot/component assertions for section order and visibility;
- plain OpenWork remains unchanged.

### Phase 2 — artifact handoff

- Add one helper that opens a finance file target as an existing right-panel artifact tab and reveals the SidePanel.
- Use it for workbook, PDF, report pack, screenshots, and evidence JSON.
- Keep Reveal in Finder/Explorer as a fallback.
- Do not add a new panel tab type.

Tests:
- clicking a run artifact opens the correct tab;
- the side panel opens for the current session;
- missing files fall back to Reveal;
- plain OpenWork behavior is unchanged.

### Phase 3 — selected-run inspector

- Add a session-scoped Run tab for the selected flow run.
- Show status, inputs, steps, approvals, outputs, evidence, and lineage.
- Open it from the Flows page and from a run card.
- Reuse existing panel primitives and artifact previews.

Tests:
- selecting a run opens the Run tab;
- run id and status are visible;
- approvals and evidence are reachable;
- the global flow list is not placed in the panel.

### Phase 4 — parity and rollout

- Run the full Flows and finance suites.
- Compare old and new layouts.
- Keep the old layout behind the existing flag until parity is accepted.
- Record packaged verification separately; Windows CI availability is an external dependency.

## Implementation status

- **Phase 1:** done for the simple Flows page. It now uses the settings-width content column (`max-w-3xl`) and the same vertical rhythm; the legacy layout keeps its wider surface.
- **Phase 2:** done where the existing `ArtifactPanel` can read the file. A run output that is inside the workspace opens as an artifact tab and reveals the SidePanel. Finance outputs outside the workspace cannot be read by the workspace artifact endpoint, so they keep the native `Reveal` fallback. No second artifact type was added.
- **Phase 3:** done. A selected run opens a session-scoped `flow-run` tab. It shows status, inputs, steps, approvals, outputs, lineage, ledger verification and the raw evidence pack. It opens from the Flows page and from a finished run.
- **Phase 4:** Flows suite (`259 pass`), finance suite (`431 pass, 1 skip`), and app typecheck pass. The old layout remains behind `financeFlowsSimple`.

## Definition of done

- The Flows page looks consistent with the surrounding OpenWork UI.
- Finance outputs open in the right panel.
- A selected run can be inspected beside chat.
- No existing action, section, approval, schedule, snapshot, decision, capture, connector, role, or evidence path is lost.
- Tests pass.
- A PR is opened and merged only after review.
