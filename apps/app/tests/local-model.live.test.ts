import { describe, expect, test } from "bun:test";

import { chatLocalModel, probeLocalModel } from "../src/finance/local-model/client";

const baseUrl = process.env.OPENWORK_LOCAL_MODEL_BASE_URL;
const model = process.env.OPENWORK_LOCAL_MODEL_MODEL;

// Live test: skipped unless a real Ollama/MLX/vLLM endpoint is configured.
const live = baseUrl && model ? test : test.skip;

describe("live local model", () => {
  live("probes the configured model", async () => {
    const probe = await probeLocalModel({ baseUrl: baseUrl!, model: model! });
    expect(probe.ok).toBe(true);
  }, 30_000);

  live("returns a short answer", async () => {
    const reply = await chatLocalModel(
      { baseUrl: baseUrl!, model: model!, timeoutMs: 30_000 },
      [{ role: "user", content: "Reply with the word ready." }],
    );
    expect(reply.content.length).toBeGreaterThan(0);
  }, 60_000);
});
