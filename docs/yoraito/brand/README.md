# Slice 1 brand demo

Recorded from `apps/app/brand.html` by Playwright.

| File | What it is |
|---|---|
| `light.png` | Full-page light theme |
| `dark.png` | Full-page dark theme |
| `failure.png` | Blocked drift scenario from the scenario factory |
| `demo.webm` | 1440×1000 recording of the brand board |
| `trace.zip` | Playwright trace (steps, DOM snapshots, network) |

Reproduce:

```bash
pnpm --filter @openwork/app test:brand
pnpm --filter @openwork/app demo:brand
```

Artifacts are written to `apps/app/demo-artifacts/brand/`; the copies here are the committed evidence.
