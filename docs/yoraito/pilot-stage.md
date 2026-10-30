# Pilot stage — FinAdvantage read-only workspace

| | |
|---|---|
| Status | Built; unit tests, Playwright demo, app build, and local pilot bundle pass |
| Mode | Read-only; no ERP/CRP credentials required |
| Local model | MLX default (`:11500`, `Qwen3.5-4B`); Ollama optional |
| Bundle | `apps/app/yoraito-pilot-v0.zip` (generated; not committed) |

## The five tasks

1. Open the branded shell (`brand.html`).
2. Prove a spreadsheet total (`calc-receipt.html?scenario=match`).
3. Reconcile a bank statement (`bank-rec.html`).
4. Connect the local model and explain a receipt (`calc-receipt.html?scenario=stale`).
5. Record a walkthrough with screen + notes.

## What the pilot captures

- Task status and completion.
- Local model state (connected or not).
- Recording name and notes.
- Free-form feedback.
- One exported JSON report (`yoraito-pilot-YYYY-MM-DD.json`).

## No-ERP / no-CRP mode

The user shares a browser window and performs the task. The pilot records the screen and accepts notes. It does not store credentials. The desktop build will attach DOM events and turn the walkthrough into a recipe; the web pilot is deliberately the lower-risk version.

## Bundle

```bash
pnpm --filter @openwork/app pilot:pack
# apps/app/yoraito-pilot-v0.zip
```

Unzip and run `start.command` (macOS) or `start.cmd` (Windows). It serves the static app on `http://127.0.0.1:8099` and opens `pilot.html`.

This is a **local web bundle**, not a signed native installer. It is for controlled pilot use; native packaging remains a later step.

## Verification

- `test:pilot` — 7 pass
- `demo:pilot` — 1 pass
- `typecheck` — pass
- `build` — pass
- `pilot:pack` — 6.2 MB zip
- No OpenWork capability removed; the pilot is additive.

## Next

Journal approval/posting (propose → second-person approve → post → read-back → receipt → reversal), then recipes and the browser portal.
