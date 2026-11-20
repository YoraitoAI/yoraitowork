import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { duckdbModuleSpecifier } from "./duckdb-module";

const HIDDEN_ROW_COLUMN = "__yoraito_row_number__";
const ROW_LINEAGE_LIMIT = 1_000;

type ParquetTable = { table: string; file: string; sha256: string; rows: number; columns: string[] };
type SourceColumn = { table: string; column: string };
type SourceRow = { table: string; parquetFile: string; rowNumber: number };

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }
function quote(value: string): string { return `'${value.replace(/'/g, "''")}'`; }
/**
 * DuckDB hands back dates, decimals and timestamps as wrapper objects (a date is {"days":20605}, a decimal is its digits
 * and a scale). Passed through as they are, a reader has to decode them, and a model that does gets dates wrong by a day
 * or has to re-run a query with casts. Each wrapper already knows how to print itself, so use that: "2026-06-01",
 * "300.50", "2026-06-01 10:30:15". A decimal with up to 15 significant digits becomes a number, which is exact at
 * that size; a longer one stays text rather than lose digits.
 */
const DUCKDB_TEXT_VALUES: ReadonlySet<string> = new Set([
  "DuckDBDateValue", "DuckDBTimeValue", "DuckDBTimeTZValue", "DuckDBTimestampValue", "DuckDBTimestampTZValue",
  "DuckDBTimestampSecondsValue", "DuckDBTimestampMillisecondsValue", "DuckDBTimestampNanosecondsValue",
  "DuckDBIntervalValue", "DuckDBUUIDValue",
]);

function normalize(value: unknown): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value && typeof value === "object") {
    const kind = value.constructor?.name;
    if (kind && DUCKDB_TEXT_VALUES.has(kind)) return String(value);
    if (kind === "DuckDBDecimalValue") {
      const text = String(value);
      const significant = text.replace(/^-/, "").replace(".", "").replace(/^0+/, "").length;
      return significant <= 15 ? Number(text) : text;
    }
  }
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalize(entry)]));
  return value;
}

function maskSql(sql: string): string {
  let output = "";
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!;
    if (char === "'") {
      output += " ";
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") { output += "  "; index += 2; continue; }
        if (sql[index] === "'") break;
        output += " ";
        index += 1;
      }
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      while (index < sql.length && sql[index] !== "\n") { output += " "; index += 1; }
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      output += "  ";
      index += 2;
      while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) { output += " "; index += 1; }
      if (index < sql.length) { output += " "; index += 1; }
      continue;
    }
    output += char;
  }
  return output;
}

function topLevelIndex(text: string, pattern: RegExp): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && pattern.exec(text.slice(index))?.index === 0) return index;
  }
  return -1;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") depth = Math.max(0, depth - 1);
    else if (text[index] === "," && depth === 0) { parts.push(text.slice(start, index).trim()); start = index + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function referencedTables(statement: string): string[] {
  const masked = maskSql(statement);
  const found: string[] = [];
  for (const match of masked.matchAll(/\b(?:from|join)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi)) {
    const table = match[1]!;
    if (!found.includes(table)) found.push(table);
  }
  return found;
}

function selectList(statement: string): { index: number; list: string } | null {
  const masked = maskSql(statement);
  const select = /\bselect\s+/i.exec(masked);
  if (!select) return null;
  const start = (select.index ?? 0) + select[0].length;
  const from = topLevelIndex(masked.slice(start), /\bfrom\b/i);
  if (from < 0) return null;
  return { index: start, list: masked.slice(start, start + from) };
}

function simpleRowQuery(statement: string): { table: string; rowExpression: string } | null {
  const masked = maskSql(statement).trim();
  if (!/^select\b/i.test(masked)) return null;
  if (/\b(distinct|join|union|intersect|except|group\s+by|having|qualify|over\s*\()\b/i.test(masked)) return null;
  if (/\b(count|sum|avg|min|max|median|stddev|variance|string_agg|list|array_agg|first|last)\s*\(/i.test(masked)) return null;
  if (/\bfrom\s*\(/i.test(masked)) return null;
  const select = selectList(statement);
  if (!select) return null;
  const from = /\bfrom\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+(?:as\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?/i.exec(masked);
  if (!from) return null;
  const table = from[1]!;
  const candidate = from[2];
  const alias = candidate && !/^(where|order|limit|group|having|qualify|union)$/i.test(candidate) ? candidate : table;
  return { table, rowExpression: `${alias}.${HIDDEN_ROW_COLUMN}` };
}

function columnLineage(statement: string, tables: ParquetTable[], outputColumns: string[]): Array<{ result: string; sources: SourceColumn[] }> {
  const schemas = new Map(tables.map((table) => [table.table, new Set(table.columns)]));
  const selected = selectList(statement);
  const items = selected?.list.split(",").map((item) => item.trim()).filter(Boolean) ?? [];
  const result: Array<{ result: string; sources: SourceColumn[] }> = [];
  for (const [index, output] of outputColumns.entries()) {
    const expression = items[index] ?? "";
    const sources: SourceColumn[] = [];
    const add = (table: string, column: string) => {
      if (!sources.some((source) => source.table === table && source.column === column)) sources.push({ table, column });
    };
    if (expression === "*" || expression.endsWith(".*")) {
      const onlyTable = expression.endsWith(".*") ? expression.slice(0, -2).replace(/["`]/g, "") : null;
      for (const table of tables) {
        if (onlyTable && table.table !== onlyTable) continue;
        for (const column of table.columns) add(table.table, column);
      }
    } else {
      for (const table of tables) {
        for (const column of table.columns) {
          const qualified = new RegExp(`\\b${table.table}\\s*\\.\\s*${column}\\b`, "i");
          const bare = new RegExp(`\\b${column}\\b`, "i");
          if (qualified.test(expression) || (!/\./.test(expression) && bare.test(expression))) add(table.table, column);
        }
      }
      if (!sources.length) {
        for (const table of tables) {
          if (schemas.get(table.table)?.has(output)) add(table.table, output);
        }
      }
    }
    result.push({ result: output, sources });
  }
  return result;
}

export const queryDuckdbTool = defineFinanceTool({
  name: "query.duckdb",
  title: "Query a snapshot with DuckDB",
  description: "Run one read-only SELECT/WITH against a snapshot's Parquet tables. Returns the query hash, snapshot manifest hash, columns, rows, and row/column lineage.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ snapshotId: z.string().min(1), sql: z.string().min(1), limit: z.number().int().positive().max(50_000).optional() }),
  outputSchema: z.object({
    snapshotId: z.string(), queryHash: z.string(), manifestHash: z.string(),
    parquetFiles: z.array(z.object({ table: z.string(), file: z.string(), sha256: z.string(), rows: z.number() })),
    columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.unknown())), truncated: z.boolean(),
    lineage: z.object({
      method: z.enum(["row_number", "table_scan"]),
      row: z.object({
        granularity: z.enum(["row", "table"]),
        sourceTables: z.array(z.object({ table: z.string(), parquetFile: z.string(), parquetHash: z.string(), rows: z.number() })),
        sourceRows: z.array(z.object({ table: z.string(), parquetFile: z.string(), rowNumber: z.number().int().nonnegative() })).optional(),
        truncated: z.boolean(),
      }),
      columns: z.array(z.object({ result: z.string(), sources: z.array(z.object({ table: z.string(), column: z.string() })) })),
    }),
  }),
  async run(input) {
    const statement = input.sql.trim();
    if (!/^(select|with)\b/i.test(statement) || /;\s*\S/.test(statement)) throw new Error("Only a single read-only SELECT or WITH query is allowed.");
    const { readFile, readdir } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const duckdbModule = await duckdbModuleSpecifier();
    const { DuckDBInstance } = await import(duckdbModule) as { DuckDBInstance: { create(path: string): Promise<{ closeSync?(): void; connect(): Promise<{ run(sql: string): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; runAndReadUntil(sql: string, targetRowCount: number): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; disconnectSync(): void }> }> } };
    const parquetDir = join(dataRoot(), "snapshots", input.snapshotId, "parquet");
    const files = (await readdir(parquetDir)).filter((file) => file.endsWith(".parquet"));
    if (!files.length) throw new Error(`Snapshot ${input.snapshotId} has no Parquet tables.`);
    const parquetFiles = await Promise.all(files.map(async (file) => {
      const bytes = await readFile(join(parquetDir, file));
      return { table: file.slice(0, -".parquet".length).replace(/[^a-zA-Z0-9_]/g, "_"), file, sha256: createHash("sha256").update(bytes).digest("hex"), rows: 0, columns: [] as string[] };
    }));
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    try {
      const tables: ParquetTable[] = [];
      for (const file of parquetFiles) {
        const path = join(parquetDir, file.file);
        await connection.run(`CREATE VIEW ${file.table} AS SELECT *, file_row_number AS ${HIDDEN_ROW_COLUMN} FROM read_parquet(${quote(path)}, file_row_number=true)`);
        const schema = await connection.run(`DESCRIBE ${file.table}`);
        const schemaRows = await schema.getRowObjects() as Array<{ column_name?: string }>;
        const count = await connection.run(`SELECT count(*) AS rows FROM ${file.table}`);
        const countRows = await count.getRowObjects() as Array<{ rows?: number }>;
        tables.push({ ...file, rows: Number(countRows[0]?.rows ?? 0), columns: schemaRows.map((row) => String(row.column_name ?? "")).filter((column) => column !== HIDDEN_ROW_COLUMN) });
      }
      const limit = input.limit ?? 10_000;
      // Read only as many rows as the caller can receive, plus one to know whether there were more. A large
      // result is never pulled into memory whole.
      const result = await connection.runAndReadUntil(statement, limit + 1);
      const rawRows = (await result.getRowObjects() as Array<Record<string, unknown>>).slice(0, limit + 1).map((row) => normalize(row) as Record<string, unknown>);
      const rows = rawRows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== HIDDEN_ROW_COLUMN)));
      const manifest = await readFile(join(dataRoot(), "snapshots", input.snapshotId, "manifest.json"));
      const manifestHash = createHash("sha256").update(manifest).digest("hex");
      const usedTables = tables.filter((table) => referencedTables(statement).includes(table.table));
      const lineageTables = usedTables.length ? usedTables : tables;
      const simple = simpleRowQuery(statement);
      let sourceRows: SourceRow[] | undefined;
      let rowTruncated = false;
      if (simple) {
        try {
          const select = selectList(statement);
          const hiddenQuery = select
            ? `${statement.slice(0, select.index)}${simple.rowExpression} AS ${HIDDEN_ROW_COLUMN}, ${statement.slice(select.index)}`
            : statement;
          const hiddenResult = await connection.runAndReadUntil(hiddenQuery, limit + 1);
          const hiddenRows = (await hiddenResult.getRowObjects() as Array<Record<string, unknown>>).slice(0, limit + 1).map((row) => normalize(row) as Record<string, unknown>);
          const sourceTable = tables.find((table) => table.table === simple.table);
          if (sourceTable && hiddenRows.length === rows.length) {
            sourceRows = hiddenRows.slice(0, ROW_LINEAGE_LIMIT).map((row) => ({
              table: sourceTable.table, parquetFile: sourceTable.file,
              rowNumber: Number(row[HIDDEN_ROW_COLUMN] ?? 0),
            }));
            rowTruncated = hiddenRows.length > ROW_LINEAGE_LIMIT;
          }
        } catch {
          sourceRows = undefined;
        }
      }
      return {
        snapshotId: input.snapshotId, manifestHash,
        parquetFiles: tables.map((table) => ({ table: table.table, file: table.file, sha256: table.sha256, rows: table.rows })),
        queryHash: createHash("sha256").update(JSON.stringify({ snapshotId: input.snapshotId, manifestHash, parquetHashes: tables.map((table) => table.sha256), sql: statement })).digest("hex"),
        columns: rows[0] ? Object.keys(rows[0]) : [],
        rows: rows.slice(0, limit),
        truncated: rows.length > limit,
        lineage: {
          method: sourceRows ? "row_number" : "table_scan",
          row: {
            granularity: sourceRows ? "row" : "table",
            sourceTables: lineageTables.map((table) => ({ table: table.table, parquetFile: table.file, parquetHash: table.sha256, rows: table.rows })),
            ...(sourceRows ? { sourceRows } : {}),
            truncated: rowTruncated,
          },
          columns: columnLineage(statement, lineageTables, rows[0] ? Object.keys(rows[0]) : []),
        },
      };
    } finally {
      connection.disconnectSync();
      // Each call makes its own in-memory database; without this it keeps its buffer pool and threads until garbage collection.
      instance.closeSync?.();
    }
  },
});

export const duckdbQueryOperations: FinanceTool[] = [queryDuckdbTool];
