import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { duckdbModuleSpecifier } from "./duckdb-module";

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }
function quote(value: string): string { return `'${value.replace(/'/g, "''")}'`; }

/**
 * The message a person reads when a file no longer has the columns a flow was built for. Plain sentences, no JSON:
 * it is shown to accountants on the Flows page and read by the agent.
 */
export function contractFailureMessage(table: string, drift: { missing: string[]; extra: string[]; typeMismatches: Array<{ name: string; expected: string; actual: string }> }): string {
  const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(", ");
  const parts: string[] = [];
  if (drift.missing.length) parts.push(`the file has no ${drift.missing.length === 1 ? "column" : "columns"} ${quoted(drift.missing)}`);
  if (drift.extra.length) parts.push(`it has ${drift.extra.length === 1 ? "an unexpected column" : "unexpected columns"} ${quoted(drift.extra)}`);
  for (const mismatch of drift.typeMismatches) parts.push(`column "${mismatch.name}" holds ${mismatch.actual} values, not ${mismatch.expected}`);
  const renamed = drift.missing.length > 0 && drift.extra.length > 0 ? " A column may have been renamed." : "";
  return `Schema contract failed for ${table}: ${parts.join("; ")}.${renamed} Check that this is the right file. If the layout changed on purpose, update the flow.`;
}

export const dataContractTool = defineFinanceTool({
  name: "data.contract",
  title: "Enforce a Parquet table contract",
  description: "Check a snapshot Parquet table against the columns a flow relies on. Fails closed on a missing column, an extra column (unless allowExtraColumns), or a changed type. type is optional: leave it out to check names only, which is the right default because inferred types can move between months (whole numbers one month, decimals the next). Give a type only for a column whose type is stable. Read the table's columns from the data.ingest result, then list the ones the flow uses.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    snapshotId: z.string().min(1),
    table: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
    columns: z.array(z.object({ name: z.string().min(1), type: z.string().min(1).optional() })).min(1),
    allowExtraColumns: z.boolean().optional(),
  }),
  outputSchema: z.object({
    snapshotId: z.string(), table: z.string(), parquetHash: z.string(), rows: z.number().int().nonnegative(),
    columns: z.array(z.object({ name: z.string(), type: z.string() })),
    missing: z.array(z.string()), extra: z.array(z.string()),
    typeMismatches: z.array(z.object({ name: z.string(), expected: z.string(), actual: z.string() })),
  }),
  async run(input) {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const parquetPath = join(dataRoot(), "snapshots", input.snapshotId, "parquet", `${input.table}.parquet`);
    const bytes = await readFile(parquetPath);
    const duckdbModule = await duckdbModuleSpecifier();
    const { DuckDBInstance } = await import(duckdbModule) as { DuckDBInstance: { create(path: string): Promise<{ closeSync?(): void; connect(): Promise<{ run(sql: string): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; disconnectSync(): void }> }> } };
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    try {
      const schema = await connection.run(`DESCRIBE SELECT * FROM read_parquet(${quote(parquetPath)})`);
      const schemaRows = await schema.getRowObjects() as Array<{ column_name?: string; column_type?: string }>;
      const columns = schemaRows.map((row) => ({ name: String(row.column_name ?? ""), type: String(row.column_type ?? "") }));
      const count = await connection.run(`SELECT count(*) AS rows FROM read_parquet(${quote(parquetPath)})`);
      const countRows = await count.getRowObjects() as Array<{ rows?: number }>;
      const expected = new Map(input.columns.map((column) => [column.name, column]));
      const actual = new Map(columns.map((column) => [column.name, column.type]));
      const missing = input.columns.filter((column) => !actual.has(column.name)).map((column) => column.name);
      const extra = input.allowExtraColumns ? [] : columns.filter((column) => !expected.has(column.name)).map((column) => column.name);
      const typeMismatches = input.columns.flatMap((column) => {
        const actualType = actual.get(column.name);
        return column.type && actualType && column.type.toUpperCase() !== actualType.toUpperCase()
          ? [{ name: column.name, expected: column.type.toUpperCase(), actual: actualType.toUpperCase() }]
          : [];
      });
      const drift = missing.length || extra.length || typeMismatches.length;
      if (drift) {
        throw new Error(contractFailureMessage(input.table, { missing, extra, typeMismatches }));
      }
      return {
        snapshotId: input.snapshotId, table: input.table, parquetHash: createHash("sha256").update(bytes).digest("hex"),
        rows: Number(countRows[0]?.rows ?? 0), columns, missing, extra, typeMismatches,
      };
    } finally {
      connection.disconnectSync();
      // Each call makes its own in-memory database; without this it keeps its buffer pool and threads until garbage collection.
      instance.closeSync?.();
    }
  },
});

export const dataContractOperations: FinanceTool[] = [dataContractTool];
