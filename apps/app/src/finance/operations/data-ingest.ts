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
      table: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
      label: z.string().min(1).max(200).optional(),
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
    const snapshot = await dataSnapshotTool.run({
      ...(input.snapshotId ? { snapshotId: input.snapshotId } : {}),
      ...(input.entity ? { entity: input.entity } : {}),
      ...(input.period ? { period: input.period } : {}),
      sourceFiles: input.sources.map((source) => ({ path: source.path, ...(source.label ? { label: source.label } : {}) })),
    }) as { snapshotId: string; manifestPath: string; files: Array<{ name: string; sourceHash: string; bytes: number }> };
    const parquet = [];
    for (const [index, source] of input.sources.entries()) {
      const file = snapshot.files[index]?.name;
      if (!file) throw new Error(`Snapshot did not record source file ${source.path}.`);
      const result = await dataParquetTool.run({ snapshotId: snapshot.snapshotId, file, table: source.table }) as {
        parquetPath: string; parquetHash: string; rows: number; columns: Array<{ name: string; type: string }>;
      };
      parquet.push({ table: source.table, file, parquetHash: result.parquetHash, rows: result.rows, columns: result.columns });
    }
    return { snapshotId: snapshot.snapshotId, manifestPath: snapshot.manifestPath, files: snapshot.files, parquet };
  },
});

export const dataIngestOperations: FinanceTool[] = [dataIngestTool];
