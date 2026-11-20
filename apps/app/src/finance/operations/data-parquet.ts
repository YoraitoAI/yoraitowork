import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { parseDelimited } from "../data/delimited";
import { duckdbModuleSpecifier } from "./duckdb-module";
import { decodeText, isUtf8, notUtf8Message } from "./text-encoding";

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }

function quote(value: string): string { return `'${value.replace(/'/g, "''")}'`; }

/**
 * Choose the sheet to read: by name, by 0-based position, or the first visible one. A hidden sheet is read only when asked
 * for by name or position: scratch and helper sheets are often hidden, and reading one as the data gives a wrong answer.
 */
export function pickSheet<T extends { name: string; hidden?: boolean }>(sheets: T[], wanted?: string | number): T {
  if (sheets.length === 0) throw new Error("XLSX snapshot has no sheets.");
  if (wanted === undefined) return (sheets.find((sheet) => !sheet.hidden) ?? sheets[0]) as T;
  const found = typeof wanted === "number" ? sheets[wanted] : sheets.find((sheet) => sheet.name === wanted);
  if (!found) throw new Error(`Sheet ${JSON.stringify(wanted)} not found. Available sheets: ${sheets.map((sheet) => sheet.name).join(", ")}.`);
  return found;
}

/** How far down to look for the heading row. Real exports can carry a long preamble. */
const HEADER_SCAN_ROWS = 100;

const isNumberLike = (value: string): boolean => value.trim() !== "" && Number.isFinite(Number(value.replace(/[,$%\s]/g, "")));

/**
 * Index of the header row in a sheet grid. A number is 1-based and used as given.
 * "auto" skips title and account-detail rows: the first row (within the top
 * HEADER_SCAN_ROWS) that fills at least 60% of the widest row, holds only text, and is
 * followed by an equally substantial row.
 * With no option, or no match, row 0. Works the same for spreadsheets and CSV/TSV.
 */
export function selectHeaderRow(grid: string[][], headerRow?: number | "auto"): number {
  if (headerRow === undefined) return 0;
  if (headerRow !== "auto") {
    if (headerRow > grid.length) throw new Error(`headerRow ${headerRow} is past the end of the sheet (${grid.length} rows).`);
    return headerRow - 1;
  }
  const top = grid.slice(0, HEADER_SCAN_ROWS);
  const filled = (row: string[]) => row.filter((cell) => String(cell ?? "").trim() !== "");
  const width = Math.max(0, ...top.map((row) => filled(row).length));
  const needed = Math.max(2, Math.ceil(width * 0.6));
  const index = top.findIndex((row, position) => {
    const cells = filled(row);
    if (cells.length < needed || !cells.every((cell) => !isNumberLike(String(cell)))) return false;
    // A heading row is followed by data, so the next row must be substantial too. This rejects a wide
    // account-details line sitting among other narrow ones.
    const next = grid[position + 1];
    return next === undefined || filled(next).length >= needed;
  });
  return index === -1 ? 0 : index;
}

/** The heading row used and what was skipped above it (a hash of the skipped text), for the evidence. */
function headerEvidence(grid: string[][], headerIndex: number, sha256: (text: string) => string) {
  const skipped = grid.slice(0, headerIndex);
  return { row: headerIndex + 1, skippedRows: skipped.length, ...(skipped.length ? { skippedSha256: sha256(JSON.stringify(skipped)) } : {}) };
}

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
    /** Excel only: sheet name, or 0-based position. Default: the first sheet. */
    sheet: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
    /** Excel only: 1-based header row, or "auto" to skip title rows. Default: row 1. Rows above it are dropped. */
    headerRow: z.union([z.literal("auto"), z.number().int().positive()]).optional(),
    /** Text files only (CSV, TSV, text): the file's encoding when it is not UTF-8. "windows-1252" is what Excel's "CSV" saves; "utf-16le" and "utf-16be" also work. Default UTF-8; a file that is not UTF-8 is refused, never guessed at. */
    encoding: z.string().min(1).max(40).optional(),
  }),
  outputSchema: z.object({
    snapshotId: z.string(), table: z.string(), parquetPath: z.string(), parquetHash: z.string(), rows: z.number().int().nonnegative(), columns: z.array(z.object({ name: z.string(), type: z.string() })),
    sheet: z.string().optional(),
    skippedSheets: z.array(z.string()).optional(),
    /** Which row held the headings and what sat above it, so the evidence shows what the import dropped. */
    header: z.object({ row: z.number().int().positive(), skippedRows: z.number().int().nonnegative(), skippedSha256: z.string().optional() }).optional(),
    /** Set when the file was decoded from a non-UTF-8 encoding; the raw file in the snapshot is unchanged. */
    encoding: z.string().optional(),
  }),
  async run(input) {
    const { join } = await import("node:path");
    const { readFile, writeFile, mkdir, stat, access } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const manifest = JSON.parse(await readFile(join(dataRoot(), "snapshots", input.snapshotId, "manifest.json"), "utf8")) as { files?: Array<{ name: string }> };
    if (!manifest.files?.some((file) => file.name === input.file)) throw new Error(`Snapshot ${input.snapshotId} has no file ${input.file}.`);
    const source = join(dataRoot(), "snapshots", input.snapshotId, "raw", input.file);
    const parquetDir = join(dataRoot(), "snapshots", input.snapshotId, "parquet");
    await mkdir(parquetDir, { recursive: true });
    const parquetPath = join(parquetDir, `${input.table}.parquet`);
    // A snapshot is write-once: a table that exists is never replaced, so evidence that names its hash stays true.
    if (await access(parquetPath).then(() => true, () => false)) {
      throw new Error(`Table "${input.table}" already exists in snapshot ${input.snapshotId}. A snapshot is never overwritten; use a new table name or a new snapshot.`);
    }
    const duckdbModule = await duckdbModuleSpecifier();
    const { DuckDBInstance } = await import(duckdbModule) as { DuckDBInstance: { create(path: string): Promise<{ closeSync?(): void; connect(): Promise<{ run(sql: string): Promise<{ getRowObjects(): Promise<Array<Record<string, unknown>>> }>; disconnectSync(): void }> }> } };
    const instance = await DuckDBInstance.create(":memory:");
    const connection = await instance.connect();
    let reader = "";
    let sheetName: string | undefined;
    let skippedSheets: string[] | undefined;
    let header: ReturnType<typeof headerEvidence> | undefined;
    try {
      const extension = input.file.toLowerCase().split(".").pop();
      if (["csv", "tsv", "txt"].includes(extension ?? "")) {
        const decodeFirst = !isUtf8(input.encoding);
        if (input.headerRow === undefined) {
          let readable = source;
          if (decodeFirst) {
            // Decode a copy to UTF-8 next to the table; the raw file in the snapshot stays exactly as received.
            readable = join(parquetDir, `${input.table}.utf8.csv`);
            await writeFile(readable, decodeText(new Uint8Array(await readFile(source)), input.encoding, input.file));
          }
          reader = `read_csv_auto(${quote(readable)}, header=true${extension === "tsv" ? ", delim='\\t'" : ""})`;
        } else {
          // Exports often put account details or a title above the headings. Read the text ourselves, take the
          // requested (or detected) heading row, and hand DuckDB a clean file, as for a spreadsheet.
          const parsed = parseDelimited(decodeText(new Uint8Array(await readFile(source)), input.encoding, input.file), extension === "tsv" ? "\t" : undefined, 0, true);
          const grid = [parsed.headers, ...parsed.rows];
          const headerIndex = selectHeaderRow(grid, input.headerRow);
          header = headerEvidence(grid, headerIndex, (text) => createHash("sha256").update(text).digest("hex"));
          const body = grid.slice(headerIndex + 1).filter((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
          const csvPath = join(parquetDir, `${input.table}.csv`);
          const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
          await writeFile(csvPath, [grid[headerIndex] ?? [], ...body].map((row) => row.map((value) => escape(String(value ?? ""))).join(",")).join("\n") + "\n");
          reader = `read_csv_auto(${quote(csvPath)}, header=true)`;
        }
      } else if (extension === "json" || extension === "jsonl") {
        reader = `read_json_auto(${quote(source)})`;
      } else if (extension === "parquet") {
        reader = `read_parquet(${quote(source)})`;
      } else {
        const { openXlsxWorkbook, sheetGridRows } = await import("@openwork/workbook");
        const workbook = await openXlsxWorkbook(new Uint8Array(await readFile(source)));
        const sheet = pickSheet(workbook.sheets, input.sheet);
        const data = await workbook.readSheet(sheet);
        const grid = sheetGridRows(data);
        const headerIndex = selectHeaderRow(grid, input.headerRow);
        header = headerEvidence(grid, headerIndex, (text) => createHash("sha256").update(text).digest("hex"));
        const headers = grid[headerIndex] ?? [];
        const csvPath = join(parquetDir, `${input.table}.csv`);
        const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
        await writeFile(csvPath, [headers, ...grid.slice(headerIndex + 1)].map((row) => row.map((value) => escape(String(value ?? ""))).join(",")).join("\n") + "\n");
        reader = `read_csv_auto(${quote(csvPath)}, header=true)`;
        sheetName = sheet.name;
        skippedSheets = workbook.sheets.filter((other) => other !== sheet).map((other) => other.name);
      }
      try {
        await connection.run(`CREATE TABLE ${input.table} AS SELECT * FROM ${reader}`);
      } catch (error) {
        // DuckDB's own message for a file that is not UTF-8 is accurate but gives no way forward.
        if (error instanceof Error && /invalid unicode|not utf-?8/i.test(error.message)) throw new Error(notUtf8Message(input.file));
        throw error;
      }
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
        ...(sheetName !== undefined ? { sheet: sheetName } : {}),
        ...(header ? { header } : {}),
        ...(input.encoding && !isUtf8(input.encoding) ? { encoding: input.encoding } : {}),
        // Name every sheet that was NOT read, so a multi-sheet workbook never loses data silently.
        ...(skippedSheets && skippedSheets.length ? { skippedSheets } : {}),
      };
    } finally {
      connection.disconnectSync();
      // Each call makes its own in-memory database; without this it keeps its buffer pool and threads until garbage collection.
      instance.closeSync?.();
    }
  },
});

export const dataParquetOperations: FinanceTool[] = [dataParquetTool];
