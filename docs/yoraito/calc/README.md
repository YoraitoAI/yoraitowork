# Slice 2 calculation receipt + local model demo

Recorded from `apps/app/calc-receipt.html` by Playwright, with a deterministic fake OpenAI-compatible local model on port 5301.

| File | What it is |
|---|---|
| `matched.png` | Cached total matches the recalculated total |
| `stale.png` | Workbook saved with an old total; receipt shows a mismatch |
| `local-model.png` | Local model connected; it explains the stale receipt |
| `verified.png` | Engine switched to LibreOffice headless; receipt verified |
| `demo.webm` | 1440×1000 recording of the full flow |
| `trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:calc
pnpm --filter @openwork/app demo:calc
```

The demo starts `test-support/fake-local-model.mjs`; it is a fake, not a real model. To test a real Ollama/MLX/vLLM:

```bash
OPENWORK_LOCAL_MODEL_BASE_URL=http://127.0.0.1:11434 \
OPENWORK_LOCAL_MODEL_MODEL=qwen2.5:7b-instruct \
pnpm --filter @openwork/app test:local-model
```

Artifacts are written to `apps/app/demo-artifacts/calc/`; the copies here are the committed evidence.
