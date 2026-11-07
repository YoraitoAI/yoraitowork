# Legacy heuristics and how they are scoped

The product model: the agent inspects an unfamiliar file and works out its shape; the flow freezes the steps the
agent wrote (snapshot, header row, SQL) and repeats them; DuckDB and Parquet calculate and keep the audit trail.
Detection logic inside the data operations works against that, because it guesses on one file and misreads the next.
This page lists what still guesses, so it is not mistaken for the design.

| Where | What it guesses | Status | Rule |
|---|---|---|---|
| `apps/app/src/finance/bank-rec/parse.ts` | Heading aliases, one-typo matching, balance-line wording, header row by bank vocabulary | Used by the Bank reconciliation screen only | Legacy helper. Do not extend; do not import from the data path. |
| `headerRow: "auto"` in `table.read`, `data.parquet`, `data.ingest` | Which row holds the headings | Allowed for looking around | Refused when a flow is frozen, drafted, repaired or captured (`validateNewFlow`). Flows frozen before that change still run; treat them as legacy and rewrite them with an explicit row. |

## Removed

- `groupBySettlementDate` and the `narrationOptional` setting (bank-rec) were never called by the app. Removed; the agent writes
  "group payments by settlement date" as SQL in a flow. The general near-miss and narration-threshold behaviour of the
  matcher stays, with its own tests.

## Not heuristics (keep)

- `table.read`, `data.parquet`, `data.ingest` read what they are told: sheet and heading row are explicit, and the result
  reports which row was used and what was skipped.
- `data.snapshot` and `data.parquet` are write-once; the manifest records the original path, hash, import time and source
  system.
- `data.contract` is the drift check. A flow that loads files must contain one. Leave `type` out unless it is stable from
  month to month; inferred types can change (whole numbers one month, decimals the next).

## When a file's shape changes

The contract step fails and the run stops. The agent inspects the new file, writes the changed steps, and the result is
frozen as a new flow version. Nobody maintains a mapping by hand.
