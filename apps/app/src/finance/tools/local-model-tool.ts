import { z } from "zod";

import { chatLocalModel, probeLocalModel } from "../local-model/client";
import {
  localModelConfigSchema,
  localModelMessageSchema,
  localModelProbeSchema,
  localModelReplySchema,
} from "./schemas";
import { defineFinanceTool } from "./registry";

export const localModelProbeTool = defineFinanceTool({
  name: "finance.local_model.probe",
  title: "Probe a local model",
  description:
    "Check an OpenAI-compatible local endpoint (Ollama, MLX, vLLM, LM Studio) and whether the requested model is available. No cloud fallback.",
  category: "model",
  sideEffect: "network",
  inputSchema: z.object({ config: localModelConfigSchema }),
  outputSchema: localModelProbeSchema,
  async run(input) {
    return probeLocalModel(input.config);
  },
});

export const localModelChatTool = defineFinanceTool({
  name: "finance.local_model.chat",
  title: "Ask a local model",
  description:
    "One bounded, non-streaming completion from a local model. Use it for explanation and drafting; never for arithmetic or ledger writes.",
  category: "model",
  sideEffect: "network",
  inputSchema: z.object({
    config: localModelConfigSchema,
    messages: z.array(localModelMessageSchema).min(1),
  }),
  outputSchema: localModelReplySchema,
  async run(input) {
    return chatLocalModel(input.config, input.messages);
  },
});
