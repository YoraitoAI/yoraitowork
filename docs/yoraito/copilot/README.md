# Slice 3.5 finance copilot demo

> **Removed.** The preview page and its keyword router ran the analysis tools on invented sample numbers, which is the
> opposite of the product (the agent works from the real data it is given). The analysis tools themselves remain and are
> called from chat with real inputs. This page is kept as history only.

Recorded from `apps/app/finance-copilot.html` by Playwright.

| File | What it is |
|---|---|
| `working-capital.png` | “What is our working capital and cash conversion cycle?” → DSO/DIO/DPO/CCC from `finance.analysis.working_capital` |
| `valuation.png` | “Value the company at 8x EBITDA” → DCF and multiple ranges from `finance.analysis.valuation` |
| `concentration.png` | “How concentrated are our customers?” → HHI and top shares from `finance.analysis.concentration` |
| `copilot.webm` | Ask → route → result → raw result/hash flow |
| `copilot.trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:copilot
pnpm --filter @openwork/app demo:copilot
```

The demo data is synthetic and lives in `apps/app/src/finance/copilot/router.ts`. The page calls the same `financeTools` registry as the agent and recipes; it does not re-implement analysis. “Explain with local model” requires MLX at `127.0.0.1:11500` and is not part of the deterministic demo.
