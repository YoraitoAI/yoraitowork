import { draftFlowWithLocalModel } from "../src/finance/flows/local-author";
import { createFinanceToolRegistry } from "../src/finance/tools";
const result = await draftFlowWithLocalModel({
  description: "Read a CSV of orders supplied as text with a header row, convert it to rows, and write an XLSX workbook at the supplied output path.",
  inputs: ["orders", "outputPath"],
  tools: createFinanceToolRegistry(),
  config: {
    baseUrl: process.env.MLX_BASE_URL || "http://127.0.0.1:18111/v1",
    model: process.env.MLX_MODEL || "mlx-community/Qwen3.5-4B-MLX-4bit",
    timeoutMs: 300_000,
    maxTokens: 3_000,
    thinking: "off",
  },
});
console.log(JSON.stringify({ ok: true, id: result.flow.id, steps: result.flow.steps.map((step) => step.op), rawChars: result.raw.length }, null, 2));
