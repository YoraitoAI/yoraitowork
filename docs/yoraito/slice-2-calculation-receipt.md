# Slice 2 — Spreadsheet calculation receipts

| | |
|---|---|
| Branch | `yoraito/slice-1-brand` (Slice 2 continues on the same product branch) |
| Status | Built; unit tests, typecheck, app build, and Playwright demo pass |
| Scope | Bounded formula evaluator, calculation receipt, cell anchors, cached vs recalculated, engine switch, stale/missing scenarios, local-model explanation |
| Not in scope (next) | Real `.xlsx` parsing through `packages/workbook`, real LibreOffice recalculation, app route integration |

## What changed

- `apps/app/src/finance/calc/formula.ts` — bounded evaluator: numbers, cell refs, ranges in `SUM`, `+ - * /`, parentheses, `ABS`; cycle and unknown-cell errors.
- `apps/app/src/finance/calc/receipt.ts` — `buildCalculationReceipt` / `verifyCalculationReceipt`; formula, source cells, cached value, recalculated value, difference, tolerance, engine, SHA-256 hash.
- `apps/app/src/finance/calc/scenario.ts` — deterministic match/stale/missing scenarios (5-account trial balance).
- `apps/app/src/finance/local-model/` — OpenAI-compatible probe/chat client, typed failures, and ready/missing/unreachable/slow/bad-response scenarios.
- `apps/app/test-support/fake-local-model.mjs` — deterministic local model for tests and demos.
- `apps/app/tests/local-model.live.test.ts` — optional live Ollama/MLX/vLLM test, skipped unless configured.
- `apps/app/demo/local-model/real-local-model.demo.spec.ts` — real MLX demo (requires `:11500`); the UI defaults to **MLX · Qwen3.5-4B** and keeps a one-click preset.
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

- Unit tests: 28 pass; 2 live tests skipped by default, **both pass against the local MLX server** (`Qwen3.5-4B-MLX-4bit`, `:11500`).
- Typecheck: pass.
- Playwright: deterministic fake-model demo pass, plus a **real MLX** demo pass (`demo:calc:live`). Videos/screenshots/traces in `docs/yoraito/calc/`.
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

## Local model coverage

- Fake OpenAI-compatible endpoint: ready, missing model, HTTP 500, timeout, malformed response.
- Live test: set `OPENWORK_LOCAL_MODEL_BASE_URL` and `OPENWORK_LOCAL_MODEL_MODEL`; otherwise skipped, never silently passed.
- UI: endpoint/model fields, test connection, explain receipt, local-only badge; no cloud fallback.
- The model explains the receipt; it does not compute or change the numbers.
- Qwen3-class reasoning is disabled by default (`enable_thinking: false`) so the answer is the message content, not a reasoning trace.
- Ollama is **not required**. It was only a second test target; the client speaks the same OpenAI-compatible API. MLX is the default and verified path. Ollama’s `qwen2.5:3b` is listed without the blob and returns 404 until pulled.
- Earlier “MLX does not work” causes, all fixed: 5s test timeout, Qwen3 reasoning returning `content:null`, the live page ignoring `?scenario=stale`, and the UI defaulting to Ollama’s port instead of MLX.

## Next

- Parse a real `.xlsx` with `packages/workbook` and use its cached values.
- Add a real LibreOffice headless adapter in a sandbox; local Office/Graph remain user-configurable.
- Put the receipt in the app shell and link it from a number.
- Add a scenario with a changed column/shape and a missing source cell.
