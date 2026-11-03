import { afterEach, describe, expect, test } from "bun:test";

import {
  LocalModelError,
  chatLocalModel,
  normalizeLocalModelBaseUrl,
  probeLocalModel,
} from "../src/finance/local-model/client";
import { createLocalModelScenario } from "../src/finance/local-model/scenario";
// @ts-expect-error — plain ESM test helper, no declaration file.
import { startFakeLocalModel } from "../test-support/fake-local-model.mjs";

const servers: { close: () => Promise<void> }[] = [];

async function fake(behavior: "ok" | "model_missing" | "http_500" | "slow" | "malformed" = "ok") {
  const server = await startFakeLocalModel({ port: 0, behavior });
  servers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe("normalizeLocalModelBaseUrl", () => {
  test("accepts a root URL and appends /v1", () => {
    expect(normalizeLocalModelBaseUrl("http://localhost:11434/")).toBe(
      "http://localhost:11434/v1",
    );
  });

  test("keeps an existing /v1", () => {
    expect(normalizeLocalModelBaseUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1",
    );
  });
});

describe("probeLocalModel", () => {
  test("connects to an OpenAI-compatible local endpoint", async () => {
    const server = await fake("ok");
    const probe = await probeLocalModel({
      baseUrl: server.url,
      model: "yoraito-essential-v1",
    });
    expect(probe.ok).toBe(true);
    if (probe.ok) expect(probe.models).toEqual(["yoraito-essential-v1"]);
  });

  test("reports a missing model without pretending it is ready", async () => {
    const server = await fake("model_missing");
    const probe = await probeLocalModel({
      baseUrl: server.url,
      model: "yoraito-essential-v1",
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) expect(probe.code).toBe("model_missing");
  });

  test("reports server errors", async () => {
    const server = await fake("http_500");
    const probe = await probeLocalModel({
      baseUrl: server.url,
      model: "yoraito-essential-v1",
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) expect(probe.code).toBe("server_error");
  });

  test("reports an unreachable endpoint", async () => {
    const probe = await probeLocalModel({
      baseUrl: "http://127.0.0.1:1",
      model: "yoraito-essential-v1",
      timeoutMs: 100,
    });
    expect(probe.ok).toBe(false);
    if (!probe.ok) expect(probe.code).toBe("unreachable");
  });
});

describe("chatLocalModel", () => {
  test("returns a deterministic local answer", async () => {
    const server = await fake("ok");
    const reply = await chatLocalModel(
      { baseUrl: server.url, model: "yoraito-essential-v1" },
      [{ role: "user", content: "Explain the mismatch in this receipt." }],
    );
    expect(reply.model).toBe("yoraito-essential-v1");
    expect(reply.content).toContain("1,200,000.00");
    expect(reply.content).toContain("1,240,500.00");
  });

  test("throws a typed error on a malformed response", async () => {
    const server = await fake("malformed");
    const promise = chatLocalModel(
      { baseUrl: server.url, model: "yoraito-essential-v1" },
      [{ role: "user", content: "hello" }],
    );
    await expect(promise).rejects.toBeInstanceOf(LocalModelError);
    await expect(promise).rejects.toMatchObject({ code: "bad_response" });
  });

  test("refuses an oversized prompt before sending it", async () => {
    const server = await fake("ok");
    const promise = chatLocalModel(
      { baseUrl: server.url, model: "yoraito-essential-v1", maxPromptChars: 10 },
      [{ role: "user", content: "this prompt is longer than ten characters" }],
    );
    await expect(promise).rejects.toMatchObject({ code: "too_large" });
  });

  test("throws a typed timeout when the model is too slow", async () => {
    const server = await fake("slow");
    const promise = chatLocalModel(
      { baseUrl: server.url, model: "yoraito-essential-v1", timeoutMs: 50 },
      [{ role: "user", content: "hello" }],
    );
    await expect(promise).rejects.toMatchObject({ code: "timeout" });
  });
});

describe("createLocalModelScenario", () => {
  test("ready scenario points at the default model", () => {
    const scenario = createLocalModelScenario("ready");
    expect(scenario.expected).toBe("ready");
    expect(scenario.behavior).toBe("ok");
    expect(scenario.config.model).toBe("yoraito-essential-v1");
  });

  test("failure scenarios carry the expected failure code", () => {
    expect(createLocalModelScenario("missing_model").expected).toBe("model_missing");
    expect(createLocalModelScenario("unreachable").expected).toBe("unreachable");
    expect(createLocalModelScenario("slow").expected).toBe("timeout");
    expect(createLocalModelScenario("bad_response").expected).toBe("bad_response");
  });
});
