# Slice 2 calculation receipt + local model demo

Recorded from `apps/app/calc-receipt.html` by Playwright, with a deterministic fake OpenAI-compatible local model on port 5301.

| File | What it is |
|---|---|
| `matched.png` | Cached total matches the recalculated total |
| `stale.png` | Workbook saved with an old total; receipt shows a mismatch |
| `local-model.png` | Fake local model connected; it explains the stale receipt |
| `real-local-model.png` | **Real MLX** `Qwen3.5-4B-MLX-4bit` selected via the MLX preset (now the default), explaining the stale receipt |
| `verified.png` | Engine switched to LibreOffice headless; receipt verified |
| `demo.webm` | Deterministic fake-model recording |
| `real-local-model.webm` | Real MLX recording, including the model explanation |
| `trace.zip` | Playwright trace |

Reproduce:

```bash
pnpm --filter @openwork/app test:calc
pnpm --filter @openwork/app demo:calc
```

The deterministic demo starts `test-support/fake-local-model.mjs`. Ollama is **optional**; the client is OpenAI-compatible. The verified path is MLX at `:11500`. To test a real MLX/Ollama/vLLM:

```bash
OPENWORK_LOCAL_MODEL_BASE_URL=http://127.0.0.1:11500 \
OPENWORK_LOCAL_MODEL_MODEL=mlx-community/Qwen3.5-4B-MLX-4bit \
pnpm --filter @openwork/app test:local-model

# Real MLX demo (requires the MLX server on :11500)
pnpm --filter @openwork/app demo:calc:live
```

Artifacts are written to `apps/app/demo-artifacts/calc/`; the copies here are the committed evidence.
