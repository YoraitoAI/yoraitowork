import { z } from "zod";
import { defineFinanceTool, type FinanceToolRegistry } from "./registry";

/** The operations a model may run during exploration. The description and error message are built from this list so a model never has to guess a name. */
export const EXPLORATION_OPERATIONS = [
  "table.read", "table.map", "table.filter", "table.dedupe", "table.group", "table.join", "table.to_rows",
  "query.sql", "query.duckdb",
  "data.snapshot", "data.inspect", "data.snapshots", "data.ingest", "data.records", "data.parquet", "data.contract",
  "artifact.write", "workbook.write", "workbook.template", "document.extract", "document.layout", "document.read_layout", "document.bill_of_entry", "costing.allocate", "costing.ex_bond_register", "costing.stock_vouchers",
] as const;
const ALLOWED: ReadonlySet<string> = new Set(EXPLORATION_OPERATIONS);
const OPERATION_LIST = EXPLORATION_OPERATIONS.join(", ");

export function createOperationRunTools(registry: FinanceToolRegistry) {
  return [defineFinanceTool({
    name: "finance.operation.run",
    title: "Run one supported finance operation",
    description: `Run one deterministic read/transform/artifact operation during exploration so a successful session can be captured as a flow. Writes are limited to local artifacts and workbooks; connector and journal writes are excluded. "op" must be exactly one of: ${OPERATION_LIST}. Examples: op "data.ingest" with input {"sources":[{"path":"/abs/file.xlsx"}]} loads a file into a snapshot; op "query.duckdb" with input {"snapshotId":"...","sql":"select ..."} queries it.`,
    category: "workflow",
    sideEffect: "network",
    exposure: "flow",
    inputSchema: z.object({ op: z.string().min(1), input: z.record(z.string(), z.unknown()) }),
    outputSchema: z.object({ op: z.string(), output: z.unknown() }),
    async run(input) {
      if (!ALLOWED.has(input.op)) throw new Error(`Operation ${input.op} is not permitted in the capture surface. Use exactly one of: ${OPERATION_LIST}.`);
      const tool = registry.get(input.op);
      if (!tool) throw new Error(`Unknown operation: ${input.op}`);
      return { op: input.op, output: await registry.call(input.op, input.input) };
    },
  })];
}
