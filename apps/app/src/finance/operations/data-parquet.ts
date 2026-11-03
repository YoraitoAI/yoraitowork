import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }

function quote(value: string): string { return `'${value.replace(/'/g, "''")}'`; }

export const dataParquetTool = defineFinanceTool({
  name: "data.parquet",
  title: "Convert a snapshot file to Parquet",
  description: "Read one snapshot source file with DuckDB, write an immutable Parquet table, and record schema, row count, and hashes.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({
    snapshotId: z.string().min(1),
    file: z.string().min(1),
    table: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  }),
  outputSchema: z.object({
    snapshotId: z.string(), table: z.string(), parquetPath: z.string(), parquetHash: z.string(), rows: z.number().int().nonnegative(), columns: z.array(z.object({ name: z.string(), type: z.string() })),
  }),
  async run(input) {
    const { join } = await import("node:path");
    const { readFile, writeFile, mkdir, stat } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const manifest = JSON.parse(await readFile(join(dataRoot(), "snapshots", input.snapshotId, "manifest.json"), "utf8")) as { files?: Array<{ name: string }> };
    if (!manifest.files?.some((file) => file.name === input.file)) throw new Error(`Snapshot ${input.snapshotId} has no file ${input.file}.`);
    const source = join(dataRoot(), "snapshots", input.snapshotId, "raw", input.file);
    const parquetDir = join(dataRoot(), "snapshots", input.snapshotId, "parquet");
    await mkdir(parquetDir, { recursive: true });
    const parquetPath = join(parquetDir, `${input.table}.parquet`);
    const duckdbModule = process.env.YORAITO_DUCKDB_MODULE_PATH?.trim() || "@duckdb/node-api";
    const { DuckDBInstance } = await import(duckdbModule) as { DuckDBInstance: { create(path: string): Promise<{ connect(): Promise<{ run(sql: string): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; disconnectSync(): void }> }> } };
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    let reader = "";
    try {
      const extension = input.file.toLowerCase().split(".").pop();
      if (["csv", "tsv", "txt"].includes(extension ?? "")) {
        reader = `read_csv_auto(${quote(source)}, header=true${extension === "tsv" ? ", delim='\\t'" : ""})`;
      } else if (extension === "json" || extension === "jsonl") {
        reader = `read_json_auto(${quote(source)})`;
      } else if (extension === "parquet") {
        reader = `read_parquet(${quote(source)})`;
      } else {
        const { openXlsxWorkbook, sheetGridRows } = await import("@openwork/workbook");
        const workbook = await openXlsxWorkbook(new Uint8Array(await readFile(source)));
        const sheet = workbook.sheets[0];
        if (!sheet) throw new Error("XLSX snapshot has no sheets.");
        const data = await workbook.readSheet(sheet);
        const grid = sheetGridRows(data);
        const headers = grid[0] ?? [];
        const csvPath = join(parquetDir, `${input.table}.csv`);
        const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
        await writeFile(csvPath, [headers, ...grid.slice(1)].map((row) => row.map((value) => escape(String(value ?? ""))).join(",")).join("\n") + "\n");
        reader = `read_csv_auto(${quote(csvPath)}, header=true)`;
      }
      await connection.run(`CREATE TABLE ${input.table} AS SELECT * FROM ${reader}`);
      await connection.run(`COPY ${input.table} TO ${quote(parquetPath)} (FORMAT PARQUET)`);
      const schema = await connection.run(`DESCRIBE ${input.table}`);
      const schemaRows = await schema.getRowObjects() as Array<{ column_name?: string; column_type?: string }>;
      const count = await connection.run(`SELECT count(*) AS rows FROM ${input.table}`);
      const countRows = await count.getRowObjects() as Array<{ rows?: number }>;
      const bytes = await readFile(parquetPath);
      return {
        snapshotId: input.snapshotId, table: input.table, parquetPath,
        parquetHash: createHash("sha256").update(bytes).digest("hex"),
        rows: Number(countRows[0]?.rows ?? 0),
        columns: schemaRows.map((row) => ({ name: String(row.column_name ?? ""), type: String(row.column_type ?? "") })),
      };
    } finally { connection.disconnectSync(); }
  },
});

export const dataParquetOperations: FinanceTool[] = [dataParquetTool];
