# Slice 2 — Spreadsheet calculation receipts

| | |
|---|---|
| Branch | `yoraito/slice-1-brand` (Slice 2 continues on the same product branch) |
| Status | Built; unit tests, typecheck, app build, and Playwright demo pass |
| Scope | Bounded formula evaluator, calculation receipt, cell anchors, cached vs recalculated, engine switch, stale/missing scenarios |
| Not in scope (next) | Real `.xlsx` parsing through `packages/workbook`, real LibreOffice recalculation, app route integration |

## What changed

- `apps/app/src/finance/calc/formula.ts` — bounded evaluator: numbers, cell refs, ranges in `SUM`, `+ - * /`, parentheses, `ABS`; cycle and unknown-cell errors.
- `apps/app/src/finance/calc/receipt.ts` — `buildCalculationReceipt` / `verifyCalculationReceipt`; formula, source cells, cached value, recalculated value, difference, tolerance, engine, SHA-256 hash.
- `apps/app/src/finance/calc/scenario.ts` — deterministic match/stale/missing scenarios (5-account trial balance).
- `apps/app/src/calc-receipt-preview.tsx` + `calc-receipt.html` — receipt board: click a total, see formula, sources, cached/recalculated, difference, engine, hash, verify.
- `apps/app/demo/calc/calc-receipt.demo.spec.ts` + `playwright.calc.config.ts` — recorded demo.
- Vite second/third entries remain additive; existing app entry untouched.

## Verification

```bash
pnpm --filter @openwork/app typecheck
pnpm --filter @openwork/app test:calc
pnpm --filter @openwork/app build
pnpm --filter @openwork/app demo:calc
```

- Unit tests: 16 pass (`calc-formula`, `calc-receipt`, `calc-scenario`, `calc-preview`).
- Typecheck: pass.
- Playwright: 1 pass; video/screenshots/trace in `docs/yoraito/calc/`.
- No OpenWork route, provider, tool, or automation removed. This is a new finance module and demo page.

## What this proves

A total is not “trusted” because it is displayed. It carries:

- the formula and the source cells,
- the cached value from the file,
- an independent recalculation,
- a status (`match`, `mismatch`, `missing`),
- the engine that produced it,
- a stable hash and a verify action.

The stale scenario is the important one: the file says `1,200,000`, the recalculation says `1,240,500`, and the receipt refuses to call it matched.

## Next

- Parse a real `.xlsx` with `packages/workbook` and use its cached values.
- Add a real LibreOffice headless adapter in a sandbox; local Office/Graph remain user-configurable.
- Put the receipt in the app shell and link it from a number.
- Add a scenario with a changed column/shape and a missing source cell.
