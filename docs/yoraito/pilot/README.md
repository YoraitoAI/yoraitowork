# Read-only pilot demo

Recorded from `apps/app/pilot.html` by Playwright.

| File | What it is |
|---|---|
| `pilot.png` | Five-task pilot workspace with local model and report |
| `demo.webm` | Sample walkthrough → tasks → report export |
| `trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:pilot
pnpm --filter @openwork/app demo:pilot
pnpm --filter @openwork/app pilot:pack
```

`pilot:pack` builds a local bundle at `apps/app/yoraito-pilot-v0.zip` (about 6 MB). It contains the static app, bank-rec fixtures, `start.command`/`start.cmd`, and a pilot README. The zip is intentionally not committed.
