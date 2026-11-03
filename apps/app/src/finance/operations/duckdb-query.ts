import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }
function quote(value: string): string { return `'${value.replace(/'/g, "''")}'`; }
function normalize(value: unknown): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalize(entry)]));
  return value;
}

export const queryDuckdbTool = defineFinanceTool({
  name: "query.duckdb",
  title: "Query a snapshot with DuckDB",
  description: "Run one read-only SELECT/WITH against a snapshot's Parquet tables. Returns the query hash, snapshot manifest hash, columns, and rows.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ snapshotId: z.string().min(1), sql: z.string().min(1), limit: z.number().int().positive().max(50_000).optional() }),
  outputSchema: z.object({
    snapshotId: z.string(), queryHash: z.string(), manifestHash: z.string(),
    parquetFiles: z.array(z.object({ table: z.string(), sha256: z.string(), rows: z.number() })),
    columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.unknown())), truncated: z.boolean(),
  }),
  async run(input) {
    const statement = input.sql.trim();
    if (!/^(select|with)\b/i.test(statement) || /;\s*\S/.test(statement)) throw new Error("Only a single read-only SELECT or WITH query is allowed.");
    const { readFile, readdir } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const duckdbModule = process.env.YORAITO_DUCKDB_MODULE_PATH?.trim() || "@duckdb/node-api";
    const { DuckDBInstance } = await import(duckdbModule) as { DuckDBInstance: { create(path: string): Promise<{ connect(): Promise<{ run(sql: string): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; disconnectSync(): void }> }> } };
    const parquetDir = join(dataRoot(), "snapshots", input.snapshotId, "parquet");
    const files = (await readdir(parquetDir)).filter((file) => file.endsWith(".parquet"));
    if (!files.length) throw new Error(`Snapshot ${input.snapshotId} has no Parquet tables.`);
    const parquetFiles = await Promise.all(files.map(async (file) => {
      const bytes = await readFile(join(parquetDir, file));
      return { table: file.slice(0, -".parquet".length).replace(/[^a-zA-Z0-9_]/g, "_"), sha256: createHash("sha256").update(bytes).digest("hex"), rows: 0 };
    }));
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    try {
      for (const file of files) {
        const table = file.slice(0, -".parquet".length).replace(/[^a-zA-Z0-9_]/g, "_");
        await connection.run(`CREATE VIEW ${table} AS SELECT * FROM read_parquet(${quote(join(parquetDir, file))})`);
      }
      const result = await connection.run(statement);
      const rows = (await result.getRowObjects() as Array<Record<string, unknown>>).map((row) => normalize(row) as Record<string, unknown>);
      const limit = input.limit ?? 10_000;
      const manifest = await readFile(join(dataRoot(), "snapshots", input.snapshotId, "manifest.json"));
      const manifestHash = createHash("sha256").update(manifest).digest("hex");
      const counted = await Promise.all(parquetFiles.map(async (file) => {
        const count = await connection.run(`SELECT count(*) AS rows FROM ${file.table}`);
        const values = await count.getRowObjects() as Array<{ rows?: number }>;
        return { ...file, rows: Number(values[0]?.rows ?? 0) };
      }));
      return {
        snapshotId: input.snapshotId, manifestHash, parquetFiles: counted,
        queryHash: createHash("sha256").update(JSON.stringify({ snapshotId: input.snapshotId, manifestHash, parquetHashes: counted.map((file) => file.sha256), sql: statement })).digest("hex"),
        columns: rows[0] ? Object.keys(rows[0]) : [],
        rows: rows.slice(0, limit),
        truncated: rows.length > limit,
      };
    } finally { connection.disconnectSync(); }
  },
});

export const duckdbQueryOperations: FinanceTool[] = [queryDuckdbTool];
