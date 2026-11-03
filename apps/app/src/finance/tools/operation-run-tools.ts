import { z } from "zod";
import { defineFinanceTool, type FinanceToolRegistry } from "./registry";

const SAFE = /^(?:table\.(?:read|map|filter|dedupe|group|join|to_rows)|query\.sql|data\.snapshot|data\.inspect|data\.parquet|data\.contract|data\.snapshots|data\.ingest|data\.records|query\.duckdb|artifact\.write|workbook\.(?:write|template)|document\.extract)$/;

export function createOperationRunTools(registry: FinanceToolRegistry) {
  return [defineFinanceTool({
    name: "finance.operation.run",
    title: "Run one supported finance operation",
    description: "Run one deterministic read/transform/artifact operation during exploration so a successful session can be captured as a flow. Writes are limited to local artifacts and workbooks; connector and journal writes are excluded.",
    category: "workflow",
    sideEffect: "network",
    exposure: "flow",
    inputSchema: z.object({ op: z.string().min(1), input: z.record(z.string(), z.unknown()) }),
    outputSchema: z.object({ op: z.string(), output: z.unknown() }),
    async run(input) {
      if (!SAFE.test(input.op)) throw new Error(`Operation ${input.op} is not permitted in the capture surface.`);
      const tool = registry.get(input.op);
      if (!tool) throw new Error(`Unknown operation: ${input.op}`);
      return { op: input.op, output: await registry.call(input.op, input.input) };
    },
  })];
}
