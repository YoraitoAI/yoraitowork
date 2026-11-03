import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { dataSnapshotTool } from "./data-snapshot";
import { dataParquetTool } from "./data-parquet";

function dataRoot(): string { return process.env.YORAITO_DATA_DIR?.trim() || "data"; }

export const dataRecordsTool = defineFinanceTool({
  name: "data.records",
  title: "Snapshot connector records",
  description: "Turn arrays of connector or analysis records into an immutable snapshot and Parquet tables without writing an intermediate file by hand.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({
    snapshotId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
    entity: z.string().max(200).optional(),
    period: z.string().max(40).optional(),
    tables: z.array(z.object({
      table: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
      records: z.array(z.record(z.string(), z.unknown())).min(1),
      filename: z.string().regex(/^[a-zA-Z0-9_.-]{1,120}$/).optional(),
    })).min(1),
  }),
  outputSchema: z.object({
    snapshotId: z.string(),
    manifestPath: z.string(),
    files: z.array(z.object({ name: z.string(), sourceHash: z.string(), bytes: z.number().int().nonnegative() })),
    parquet: z.array(z.object({
      table: z.string(), file: z.string(), parquetHash: z.string(), rows: z.number().int().nonnegative(),
      columns: z.array(z.object({ name: z.string(), type: z.string() })),
    })),
  }),
  async run(input) {
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(join(tmpdir(), "yoraito-records-"));
    try {
      const sources = await Promise.all(input.tables.map(async (entry, index) => {
        const filename = entry.filename ?? `${String(index + 1).padStart(2, "0")}-${entry.table}.json`;
        const path = join(dir, filename);
        await writeFile(path, JSON.stringify(entry.records));
        return path;
      }));
      const snapshot = await dataSnapshotTool.run({
        ...(input.snapshotId ? { snapshotId: input.snapshotId } : {}),
        ...(input.entity ? { entity: input.entity } : {}),
        ...(input.period ? { period: input.period } : {}),
        sourceFiles: sources.map((path, index) => ({ path, label: input.tables[index]!.table })),
      }) as { snapshotId: string; manifestPath: string; files: Array<{ name: string; sourceHash: string; bytes: number }> };
      const parquet = [];
      for (const [index, entry] of input.tables.entries()) {
        const file = snapshot.files[index]?.name;
        if (!file) throw new Error(`Snapshot did not record table ${entry.table}.`);
        const result = await dataParquetTool.run({ snapshotId: snapshot.snapshotId, file, table: entry.table }) as {
          parquetHash: string; rows: number; columns: Array<{ name: string; type: string }>;
        };
        parquet.push({ table: entry.table, file, parquetHash: result.parquetHash, rows: result.rows, columns: result.columns });
      }
      return { snapshotId: snapshot.snapshotId, manifestPath: snapshot.manifestPath, files: snapshot.files, parquet };
    } finally { await rm(dir, { recursive: true, force: true }); }
  },
});

export const dataRecordsOperations: FinanceTool[] = [dataRecordsTool];
