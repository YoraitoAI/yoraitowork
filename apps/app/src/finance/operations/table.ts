import { z } from "zod";

import { parseDelimited } from "../bank-rec/parse";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { pickSheet, selectHeaderRow } from "./data-parquet";
import { decodeText } from "./text-encoding";

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const rowSchema = z.record(z.string(), cellSchema);
const tableSchema = z.object({
  headers: z.array(z.string()),
  rows: z.array(rowSchema),
});
const columnTypeSchema = z.enum(["string", "number", "boolean", "date", "any"]);
const contractSchema = z.object({
  columns: z.record(z.string(), columnTypeSchema),
  allowExtra: z.boolean().optional(),
});

export type TableRow = z.infer<typeof rowSchema>;
export type TableData = z.infer<typeof tableSchema>;

function rowsFromGrid(headers: string[], grid: string[][]): TableData {
  return {
    headers,
    rows: grid.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]))),
  };
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[,$£€₹\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function looksDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

function looksNumber(value: string): boolean {
  return /^[-+]?(?:\d[\d,]*)?(?:\.\d+)?%?$/.test(value.trim());
}

function matchesType(value: unknown, type: z.infer<typeof columnTypeSchema>): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (type === "any") return true;
  if (type === "string") return true;
  if (type === "number") return typeof value === "number" || (typeof value === "string" && looksNumber(value));
  if (type === "boolean") return typeof value === "boolean" || /^(true|false|yes|no|0|1)$/i.test(String(value).trim());
  if (type === "date") return typeof value === "string" && looksDate(value);
  return false;
}

function validateContract(table: TableData, contract: z.infer<typeof contractSchema> | undefined): void {
  if (!contract) return;
  for (const [column, type] of Object.entries(contract.columns)) {
    if (!table.headers.includes(column)) throw new Error(`Input contract missing column: ${column}`);
    if (type === "any" || type === "string") continue;
    const bad = table.rows.find((row) => !matchesType(row[column], type));
    if (bad) throw new Error(`Input contract expected ${column}:${type}, got ${String(bad[column])}`);
  }
  if (contract.allowExtra === false) {
    const extra = table.headers.filter((header) => !(header in contract.columns));
    if (extra.length) throw new Error(`Input contract has unexpected columns: ${extra.join(", ")}`);
  }
}

function compare(actual: unknown, op: string, expected: unknown): boolean {
  const left = numeric(actual) ?? actual;
  const right = numeric(expected) ?? expected;
  switch (op) {
    case "equals": return String(left) === String(right);
    case "not_equals": return String(left) !== String(right);
    case "contains": return String(actual ?? "").toLowerCase().includes(String(expected ?? "").toLowerCase());
    case "empty": return actual === null || actual === undefined || String(actual).trim() === "";
    case "not_empty": return !(actual === null || actual === undefined || String(actual).trim() === "");
    case "gt": return typeof left === "number" && typeof right === "number" && left > right;
    case "gte": return typeof left === "number" && typeof right === "number" && left >= right;
    case "lt": return typeof left === "number" && typeof right === "number" && left < right;
    case "lte": return typeof left === "number" && typeof right === "number" && left <= right;
    default: throw new Error(`Unknown filter operator: ${op}`);
  }
}

const tableReadSchema = tableSchema.extend({
  /** What was actually read, so a reader (and the evidence) can see which sheet and heading row were used. */
  source: z.object({
    sheet: z.string().optional(),
    sheets: z.array(z.string()).optional(),
    headerRow: z.number().int().nonnegative(),
    skippedRows: z.number().int().nonnegative(),
  }),
});

export const tableReadTool = defineFinanceTool({
  name: "table.read",
  title: "Read a table",
  description: "Read CSV, TSV, or XLSX into a bounded table, exactly as the file holds it. For XLSX, sheet names the sheet (default: the first); headerRow is the zero-based row holding the headings (default 0, the first row). Nothing is guessed: read the file, then pass the sheet and row you found. The result's source says which sheet and heading row were used and how many rows above them were skipped. headerRow \"auto\" is only for looking around; a frozen flow must name the row.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    path: z.string().min(1).optional(),
    content: z.string().optional(),
    format: z.enum(["csv", "tsv", "xlsx"]).optional(),
    headerRow: z.union([z.literal("auto"), z.number().int().min(0)]).optional(),
    sheet: z.string().optional(),
    /** CSV/TSV from a file: its encoding when it is not UTF-8 ("windows-1252" for Excel's "CSV"). A file that is not UTF-8 is refused, not read with replaced characters. */
    encoding: z.string().min(1).max(40).optional(),
    contract: contractSchema.optional(),
  }).refine((input) => Boolean(input.path || input.content !== undefined), { message: "path or content is required" }),
  outputSchema: tableReadSchema,
  async run(input) {
    const format = input.format ?? (input.path?.toLowerCase().endsWith(".xlsx") ? "xlsx" : input.path?.toLowerCase().endsWith(".tsv") ? "tsv" : "csv");
    if (format === "xlsx") {
      const { readFile } = await import("node:fs/promises");
      const bytes = input.path ? new Uint8Array(await readFile(input.path)) : Uint8Array.from(Buffer.from(input.content ?? "", "base64"));
      const { openXlsxWorkbook, sheetGridRows } = await import("@openwork/workbook");
      const workbook = await openXlsxWorkbook(bytes);
      const sheet = pickSheet(workbook.sheets, input.sheet);
      const grid = sheetGridRows(await workbook.readSheet(sheet));
      const headerIndex = input.headerRow === "auto" ? selectHeaderRow(grid, "auto") : input.headerRow ?? 0;
      if (grid.length > 0 && headerIndex >= grid.length) throw new Error(`headerRow ${headerIndex} is past the end of sheet "${sheet.name}" (${grid.length} rows).`);
      const table = {
        ...rowsFromGrid(grid[headerIndex] ?? [], grid.slice(headerIndex + 1)),
        source: { sheet: sheet.name, sheets: workbook.sheets.map((entry) => entry.name), headerRow: headerIndex, skippedRows: headerIndex },
      };
      validateContract(table, input.contract);
      return table;
    }
    const content = input.content ?? decodeText(new Uint8Array(await (await import("node:fs/promises")).readFile(input.path!)), input.encoding, input.path!);
    // Read every line as it is; the heading row is then chosen explicitly (or, for looking around, by "auto").
    const lines = parseDelimited(content, format === "tsv" ? "\t" : undefined, 0, true);
    const grid = [lines.headers, ...lines.rows];
    // A file that ends with a newline has an empty last line. It is not data, and data.ingest does not count it either.
    while (grid.length > 1 && (grid[grid.length - 1] ?? []).every((cell) => String(cell ?? "").trim() === "")) grid.pop();
    const headerIndex = input.headerRow === "auto" ? selectHeaderRow(grid, "auto") : input.headerRow ?? 0;
    if (grid.length > 1 && headerIndex >= grid.length) throw new Error(`headerRow ${headerIndex} is past the end of the file (${grid.length} lines).`);
    const table = {
      ...rowsFromGrid(grid[headerIndex] ?? [], grid.slice(headerIndex + 1)),
      source: { headerRow: headerIndex, skippedRows: headerIndex },
    };
    validateContract(table, input.contract);
    return table;
  },
});

export const tableMapTool = defineFinanceTool({
  name: "table.map",
  title: "Map table columns",
  description: "Map source column names to stable semantic names. Unknown source columns fail closed.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    mapping: z.record(z.string(), z.string()),
    strict: z.boolean().optional(),
  }),
  outputSchema: tableSchema,
  async run(input) {
    const missing = Object.entries(input.mapping)
      .filter(([role]) => !input.table.headers.includes(role))
      .map(([role]) => role);
    if (missing.length && input.strict !== false) throw new Error(`Missing mapped columns: ${missing.join(", ")}`);
    const rows = input.table.rows.map((row) => Object.fromEntries(
      Object.entries(input.mapping)
        .filter(([role]) => row[role] !== undefined)
        .map(([role, semantic]) => [semantic, row[role] ?? null]),
    ));
    return { headers: Object.values(input.mapping), rows };
  },
});

export const tableFilterTool = defineFinanceTool({
  name: "table.filter",
  title: "Filter table rows",
  description: "Filter rows with a deterministic comparison. Supports string and numeric comparisons.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    where: z.array(z.object({
      column: z.string(),
      op: z.enum(["equals", "not_equals", "contains", "empty", "not_empty", "gt", "gte", "lt", "lte"]),
      value: cellSchema.optional(),
    })).min(1),
  }),
  outputSchema: tableSchema,
  async run(input) {
    return {
      headers: input.table.headers,
      rows: input.table.rows.filter((row) => input.where.every((condition) => compare(row[condition.column], condition.op, condition.value))),
    };
  },
});

export const tableDedupeTool = defineFinanceTool({
  name: "table.dedupe",
  title: "Deduplicate table rows",
  description: "Keep the first row for a key and report how many duplicates were removed.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    key: z.union([z.string(), z.array(z.string()).min(1)]),
  }),
  outputSchema: z.object({ table: tableSchema, removed: z.number().int().nonnegative() }),
  async run(input) {
    const keys = Array.isArray(input.key) ? input.key : [input.key];
    const seen = new Set<string>();
    const rows: TableRow[] = [];
    for (const row of input.table.rows) {
      const fingerprint = JSON.stringify(keys.map((key) => row[key] ?? null));
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      rows.push(row);
    }
    return { table: { headers: input.table.headers, rows }, removed: input.table.rows.length - rows.length };
  },
});

export const tableGroupTool = defineFinanceTool({
  name: "table.group",
  title: "Group and aggregate a table",
  description: "Group rows by one or more columns and compute deterministic sum, count, min, max, or average aggregates.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    by: z.array(z.string()),
    aggregates: z.array(z.object({
      column: z.string(),
      op: z.enum(["sum", "count", "min", "max", "avg"]),
      as: z.string().min(1),
    })).min(1),
  }),
  outputSchema: tableSchema,
  async run(input) {
    const groups = new Map<string, { keys: Record<string, unknown>; rows: TableRow[] }>();
    for (const row of input.table.rows) {
      const keys = Object.fromEntries(input.by.map((key) => [key, row[key] ?? null]));
      const fingerprint = JSON.stringify(keys);
      const group = groups.get(fingerprint) ?? { keys, rows: [] };
      group.rows.push(row);
      groups.set(fingerprint, group);
    }
    const rows = [...groups.values()].map((group) => {
      const output: TableRow = { ...group.keys } as TableRow;
      for (const aggregate of input.aggregates) {
        const values = group.rows.map((row) => row[aggregate.column]);
        if (aggregate.op === "count") output[aggregate.as] = values.filter((value) => value !== null && value !== undefined && value !== "").length;
        else {
          const numbers = values.map(numeric).filter((value): value is number => value !== null);
          output[aggregate.as] = aggregate.op === "sum" ? numbers.reduce((sum, value) => sum + value, 0)
            : aggregate.op === "min" ? (numbers.length ? Math.min(...numbers) : null)
            : aggregate.op === "max" ? (numbers.length ? Math.max(...numbers) : null)
            : (numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null);
        }
      }
      return output;
    });
    return { headers: [...input.by, ...input.aggregates.map((aggregate) => aggregate.as)], rows };
  },
});

export const tableJoinTool = defineFinanceTool({
  name: "table.join",
  title: "Join two tables",
  description: "Join two tables on a key. Right-side fields are prefixed to avoid collisions.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    left: tableSchema,
    right: tableSchema,
    leftKey: z.string(),
    rightKey: z.string(),
    how: z.enum(["left", "inner"]).optional(),
    rightPrefix: z.string().optional(),
  }),
  outputSchema: tableSchema,
  async run(input) {
    const prefix = input.rightPrefix ?? "right_";
    const right = new Map(input.right.rows.map((row) => [String(row[input.rightKey] ?? ""), row]));
    const headers = [...new Set([...input.left.headers, ...input.right.headers.map((header) => `${prefix}${header}`)])];
    const rows: TableRow[] = [];
    for (const leftRow of input.left.rows) {
      const match = right.get(String(leftRow[input.leftKey] ?? ""));
      if (!match && input.how === "inner") continue;
      const row: TableRow = { ...leftRow };
      if (match) for (const [key, value] of Object.entries(match)) row[`${prefix}${key}`] = value;
      rows.push(row);
    }
    return { headers, rows };
  },
});

export const tableToRowsTool = defineFinanceTool({
  name: "table.to_rows",
  title: "Convert a table to sheet rows",
  description: "Convert a keyed table to an ordered header row plus data rows for workbook output.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    header: z.boolean().optional(),
  }),
  outputSchema: z.object({ rows: z.array(z.array(cellSchema)) }),
  async run(input) {
    return {
      rows: [
        ...(input.header === false ? [] : [input.table.headers]),
        ...input.table.rows.map((row) => input.table.headers.map((header) => row[header] ?? null)),
      ],
    };
  },
});

export const tableOperations: FinanceTool[] = [
  tableReadTool,
  tableMapTool,
  tableFilterTool,
  tableDedupeTool,
  tableGroupTool,
  tableJoinTool,
  tableToRowsTool,
];
