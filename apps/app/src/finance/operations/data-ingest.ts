import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { dataSnapshotTool } from "./data-snapshot";
import { dataParquetTool } from "./data-parquet";

export const dataIngestTool = defineFinanceTool({
  name: "data.ingest",
  title: "Snapshot and ingest source files",
  description: "Create an immutable snapshot from downloaded source files and convert each one to a Parquet table in one deterministic step.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({
    snapshotId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
    entity: z.string().max(200).optional(),
    period: z.string().max(40).optional(),
    sources: z.array(z.object({
      path: z.string().min(1),
      table: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/).optional(),
      label: z.string().min(1).max(200).optional(),
      /** Excel only: sheet name or 0-based position (default: first sheet). List a workbook once per sheet to load several. */
      sheet: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
      /** Excel only: 1-based header row, or "auto" to skip title rows (default: row 1). */
      headerRow: z.union([z.literal("auto"), z.number().int().positive()]).optional(),
      /** Text files only: the encoding when it is not UTF-8, e.g. "windows-1252" (what Excel's "CSV" saves). */
      encoding: z.string().min(1).max(40).optional(),
    })).min(1),
  }),
  outputSchema: z.object({
    snapshotId: z.string(),
    manifestPath: z.string(),
    files: z.array(z.object({ name: z.string(), sourceHash: z.string(), bytes: z.number().int().nonnegative() })),
    parquet: z.array(z.object({
      table: z.string(), file: z.string(), parquetHash: z.string(), rows: z.number().int().nonnegative(),
      columns: z.array(z.object({ name: z.string(), type: z.string() })),
      sheet: z.string().optional(),
      skippedSheets: z.array(z.string()).optional(),
      header: z.object({ row: z.number().int().positive(), skippedRows: z.number().int().nonnegative(), skippedSha256: z.string().optional() }).optional(),
      encoding: z.string().optional(),
    })),
  }),
  async run(input) {
    const snapshot = await dataSnapshotTool.run({
      ...(input.snapshotId ? { snapshotId: input.snapshotId } : {}),
      ...(input.entity ? { entity: input.entity } : {}),
      ...(input.period ? { period: input.period } : {}),
      sourceFiles: input.sources.map((source) => ({ path: source.path, ...(source.label ? { label: source.label } : {}) })),
    }) as { snapshotId: string; manifestPath: string; files: Array<{ name: string; sourceHash: string; bytes: number }> };
    const parquet = [];
    const usedTables = new Set<string>();
    const { basename } = await import("node:path");
    for (const [index, source] of input.sources.entries()) {
      const file = snapshot.files[index]?.name;
      if (!file) throw new Error(`Snapshot did not record source file ${source.path}.`);
      const base = basename(source.path).replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_]/g, "_").replace(/^([^a-zA-Z_])/, "_$1").slice(0, 60) || `source_${index + 1}`;
      let table = source.table ?? base;
      for (let suffix = 2; usedTables.has(table); suffix += 1) table = `${base}_${suffix}`;
      usedTables.add(table);
      const result = await dataParquetTool.run({
        snapshotId: snapshot.snapshotId, file, table,
        ...(source.sheet !== undefined ? { sheet: source.sheet } : {}),
        ...(source.headerRow !== undefined ? { headerRow: source.headerRow } : {}),
        ...(source.encoding ? { encoding: source.encoding } : {}),
      }) as {
        parquetPath: string; parquetHash: string; rows: number; columns: Array<{ name: string; type: string }>;
        sheet?: string; skippedSheets?: string[]; header?: { row: number; skippedRows: number; skippedSha256?: string }; encoding?: string;
      };
      parquet.push({
        table, file, parquetHash: result.parquetHash, rows: result.rows, columns: result.columns,
        ...(result.sheet !== undefined ? { sheet: result.sheet } : {}),
        ...(result.skippedSheets ? { skippedSheets: result.skippedSheets } : {}),
        ...(result.header ? { header: result.header } : {}),
        ...(result.encoding ? { encoding: result.encoding } : {}),
      });
    }
    return { snapshotId: snapshot.snapshotId, manifestPath: snapshot.manifestPath, files: snapshot.files, parquet };
  },
});

export const dataIngestOperations: FinanceTool[] = [dataIngestTool];
