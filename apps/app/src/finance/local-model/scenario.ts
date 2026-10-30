import type { LocalModelConfig } from "./client";

export type LocalModelBehavior = "ok" | "model_missing" | "http_500" | "slow" | "malformed";

export type LocalModelScenarioKind =
  | "ready"
  | "missing_model"
  | "unreachable"
  | "slow"
  | "bad_response";

export type LocalModelScenario = {
  id: string;
  title: string;
  config: LocalModelConfig;
  behavior: LocalModelBehavior;
  expected: "ready" | "model_missing" | "unreachable" | "timeout" | "bad_response" | "server_error";
};

const BASE_CONFIG: LocalModelConfig = {
  baseUrl: "http://127.0.0.1:11434",
  model: "yoraito-essential-v1",
  timeoutMs: 2_000,
};

export function createLocalModelScenario(
  kind: LocalModelScenarioKind = "ready",
  overrides: Partial<LocalModelConfig> = {},
): LocalModelScenario {
  const config = { ...BASE_CONFIG, ...overrides };
  switch (kind) {
    case "missing_model":
      return {
        id: "local-model-missing",
        title: "Model not loaded",
        config,
        behavior: "model_missing",
        expected: "model_missing",
      };
    case "unreachable":
      return {
        id: "local-model-unreachable",
        title: "Endpoint unreachable",
        config: { ...config, baseUrl: "http://127.0.0.1:1" },
        behavior: "ok",
        expected: "unreachable",
      };
    case "slow":
      return {
        id: "local-model-slow",
        title: "Slow local model",
        config: { ...config, timeoutMs: 50 },
        behavior: "slow",
        expected: "timeout",
      };
    case "bad_response":
      return {
        id: "local-model-bad-response",
        title: "Malformed response",
        config,
        behavior: "malformed",
        expected: "bad_response",
      };
    case "ready":
    default:
      return {
        id: "local-model-ready",
        title: "Local model ready",
        config,
        behavior: "ok",
        expected: "ready",
      };
  }
}
