import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const tableSchema = z.object({
  headers: z.array(z.string()),
  rows: z.array(z.record(z.string(), cellSchema)),
});

async function loadSqlite() {
  const moduleName = (process.versions as { bun?: string }).bun ? "bun:sqlite" : "node:sqlite";
  const module = await import(moduleName) as {
    DatabaseSync?: new (path: string, options?: { readOnly?: boolean; readonly?: boolean }) => {
      exec(sql: string): void;
      prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
      close(): void;
    };
    Database?: new (path: string, options?: { readOnly?: boolean; readonly?: boolean }) => {
      exec(sql: string): void;
      prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] };
      close(): void;
    };
  };
  return { DatabaseSync: module.DatabaseSync ?? module.Database! };
}

function identifier(value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new Error(`Invalid SQL identifier: ${value}`);
  return `"${value.replaceAll('"', '""')}"`;
}

export const querySqlTool = defineFinanceTool({
  name: "query.sql",
  title: "Query the run's tables",
  description: "Run a read-only SELECT/WITH query against named input tables in an isolated in-memory SQLite database. No files, ATTACH, PRAGMA, or writes.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    sql: z.string().min(1),
    tables: z.record(z.string(), tableSchema),
    limit: z.number().int().positive().max(50_000).optional(),
  }),
  outputSchema: z.object({
    columns: z.array(z.string()),
    rows: z.array(z.record(z.string(), z.unknown())),
    truncated: z.boolean(),
  }),
  async run(input) {
    const statement = input.sql.trim();
    if (!/^(select|with)\b/i.test(statement) || /;\s*\S/.test(statement)) {
      throw new Error("Only a single read-only SELECT or WITH query is allowed.");
    }
    const { DatabaseSync } = await loadSqlite();
    const db = new DatabaseSync(":memory:");
    try {
      for (const [name, table] of Object.entries(input.tables)) {
        const tableName = identifier(name);
        const columns = table.headers.map(identifier);
        db.exec(`CREATE TABLE ${tableName} (${columns.join(", ")})`);
        if (table.rows.length) {
          const insert = db.prepare(`INSERT INTO ${tableName} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
          for (const row of table.rows) {
            insert.all(...table.headers.map((header) => row[header] ?? null));
          }
        }
      }
      db.exec("PRAGMA query_only = ON");
      const limit = input.limit ?? 10_000;
      const rows = db.prepare(statement).all();
      const truncated = rows.length > limit;
      const visible = rows.slice(0, limit);
      return {
        columns: visible[0] ? Object.keys(visible[0]) : [],
        rows: visible,
        truncated,
      };
    } finally {
      db.close();
    }
  },
});

export const querySqliteTool = defineFinanceTool({
  name: "query.sqlite",
  title: "Query a local SQLite database",
  description: "Run one read-only SELECT/WITH query against a local SQLite file. Returns a database content hash with the rows; attached databases and writes are refused.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    path: z.string().min(1),
    sql: z.string().min(1),
    limit: z.number().int().positive().max(50_000).optional(),
  }),
  outputSchema: z.object({
    databaseHash: z.string(),
    columns: z.array(z.string()),
    rows: z.array(z.record(z.string(), z.unknown())),
    truncated: z.boolean(),
  }),
  async run(input) {
    const statement = input.sql.trim();
    if (!/^(select|with)\b/i.test(statement) || /;\s*\S/.test(statement)) throw new Error("Only a single read-only SELECT or WITH query is allowed.");
    const { readFile } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const bytes = await readFile(input.path);
    const { DatabaseSync } = await loadSqlite();
    const db = new DatabaseSync(input.path, (process.versions as { bun?: string }).bun ? { readonly: true } : { readOnly: true });
    try {
      const limit = input.limit ?? 10_000;
      const rows = db.prepare(statement).all();
      const visible = rows.slice(0, limit);
      return {
        databaseHash: createHash("sha256").update(bytes).digest("hex"),
        columns: visible[0] ? Object.keys(visible[0]) : [],
        rows: visible,
        truncated: rows.length > limit,
      };
    } finally { db.close(); }
  },
});

export const sqlOperations: FinanceTool[] = [querySqlTool, querySqliteTool];
