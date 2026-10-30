# Slice 3 bank reconciliation demo

Recorded from `apps/app/bank-rec.html` by Playwright.

| File | What it is |
|---|---|
| `timing.png` | Timing-difference exception, with the local model explanation |
| `ambiguous.png` | Ambiguous match with two ledger candidates |
| `xlsx.png` | Uploaded XLSX bank + ledger files; 21 matches, 6 exceptions |
| `scenario.webm` | Scenario flow: run → exception → explain |
| `xlsx.webm` | Upload XLSX flow |
| `scenario.trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:bank-rec
pnpm --filter @openwork/app demo:bank-rec
```

Fixtures are synthetic, generated with faker. See `apps/app/test-fixtures/bank-rec/SOURCES.md`. The demo uses a deterministic fake local model; the real MLX path is covered by `demo:calc:live`.
