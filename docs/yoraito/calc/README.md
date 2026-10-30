# Slice 2 calculation receipt demo

Recorded from `apps/app/calc-receipt.html` by Playwright.

| File | What it is |
|---|---|
| `matched.png` | Cached total matches the recalculated total |
| `stale.png` | Workbook saved with an old total; receipt shows a mismatch |
| `verified.png` | Engine switched to LibreOffice headless; receipt verified |
| `demo.webm` | 1440×1000 recording of the flow |
| `trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:calc
pnpm --filter @openwork/app demo:calc
```

Artifacts are written to `apps/app/demo-artifacts/calc/`; the copies here are the committed evidence.
