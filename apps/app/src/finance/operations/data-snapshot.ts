import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const sourceSchema = z.object({ path: z.string().min(1), label: z.string().min(1).max(200).optional() });

function dataRoot(): string {
  return process.env.YORAITO_DATA_DIR?.trim() || "data";
}

async function hashFile(path: string, createHash: typeof import("node:crypto").createHash): Promise<string> {
  const { readFile } = await import("node:fs/promises");
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

export const dataSnapshotTool = defineFinanceTool({
  name: "data.snapshot",
  title: "Create an immutable data snapshot",
  description: "Copy source files into an immutable client snapshot and write a manifest with hashes. No calculation runs on live files after this step.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({
    snapshotId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
    entity: z.string().max(200).optional(),
    period: z.string().max(40).optional(),
    sourceFiles: z.array(sourceSchema).min(1),
  }),
  outputSchema: z.object({
    snapshotId: z.string(),
    manifestPath: z.string(),
    files: z.array(z.object({ name: z.string(), sourceHash: z.string(), bytes: z.number().int().nonnegative() })),
  }),
  async run(input) {
    const { mkdir, copyFile, readFile, writeFile, stat } = await import("node:fs/promises");
    const { join, basename, dirname } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const snapshotId = input.snapshotId ?? `snap_${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
    const dir = join(dataRoot(), "snapshots", snapshotId);
    const rawDir = join(dir, "raw");
    await mkdir(rawDir, { recursive: true });
    const files: Array<{ name: string; sourceHash: string; bytes: number }> = [];
    for (const [index, source] of input.sourceFiles.entries()) {
      const name = `${String(index + 1).padStart(2, "0")}-${basename(source.path)}`;
      const target = join(rawDir, name);
      await copyFile(source.path, target);
      const info = await stat(target);
      files.push({ name, sourceHash: await hashFile(target, createHash), bytes: info.size });
    }
    const manifest = {
      schemaVersion: 1,
      snapshotId,
      entity: input.entity,
      period: input.period,
      createdAt: new Date().toISOString(),
      files: await Promise.all(input.sourceFiles.map(async (source, index) => ({
        name: files[index]!.name,
        label: source.label ?? basename(source.path),
        sourceHash: files[index]!.sourceHash,
        bytes: files[index]!.bytes,
      }))),
    };
    const manifestPath = join(dir, "manifest.json");
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    return { snapshotId, manifestPath, files };
  },
});

export const dataInspectTool = defineFinanceTool({
  name: "data.inspect",
  title: "Inspect a data snapshot",
  description: "Read a snapshot manifest and list its immutable source files, hashes, and Parquet tables.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ snapshotId: z.string().min(1) }),
  outputSchema: z.object({
    snapshotId: z.string(), manifest: z.record(z.string(), z.unknown()),
    parquet: z.array(z.object({ table: z.string(), file: z.string(), bytes: z.number().int().nonnegative() })),
  }),
  async run(input) {
    const { readFile, readdir, stat } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const dir = join(dataRoot(), "snapshots", input.snapshotId);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Record<string, unknown>;
    let parquet: Array<{ table: string; file: string; bytes: number }> = [];
    try {
      const files = (await readdir(join(dir, "parquet"))).filter((file) => file.endsWith(".parquet"));
      parquet = await Promise.all(files.map(async (file) => ({
        table: file.slice(0, -".parquet".length), file, bytes: (await stat(join(dir, "parquet", file))).size,
      })));
    } catch { parquet = []; }
    return { snapshotId: input.snapshotId, manifest, parquet };
  },
});

export const dataSnapshotListTool = defineFinanceTool({
  name: "data.snapshots",
  title: "List data snapshots",
  description: "List immutable client snapshots with entity, period, source file count, and Parquet table count.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({}),
  outputSchema: z.object({ snapshots: z.array(z.object({
    snapshotId: z.string(), entity: z.string().nullable(), period: z.string().nullable(), createdAt: z.string(),
    files: z.number().int().nonnegative(), parquetTables: z.number().int().nonnegative(),
  })) }),
  async run() {
    const { readFile, readdir } = await import("node:fs/promises");
    const { join } = await import("node:path");
    let ids: string[] = [];
    try { ids = (await readdir(join(dataRoot(), "snapshots"))).filter((id) => !id.startsWith(".")); } catch { ids = []; }
    const snapshots = await Promise.all(ids.map(async (snapshotId) => {
      const dir = join(dataRoot(), "snapshots", snapshotId);
      try {
        const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as {
          entity?: unknown; period?: unknown; createdAt?: unknown; files?: unknown;
        };
        let parquetTables = 0;
        try { parquetTables = (await readdir(join(dir, "parquet"))).filter((file) => file.endsWith(".parquet")).length; } catch { parquetTables = 0; }
        return {
          snapshotId,
          entity: typeof manifest.entity === "string" ? manifest.entity : null,
          period: typeof manifest.period === "string" ? manifest.period : null,
          createdAt: typeof manifest.createdAt === "string" ? manifest.createdAt : "",
          files: Array.isArray(manifest.files) ? manifest.files.length : 0,
          parquetTables,
        };
      } catch { return null; }
    }));
    return { snapshots: snapshots.filter((snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  },
});

export const dataSnapshotOperations: FinanceTool[] = [dataSnapshotTool, dataInspectTool, dataSnapshotListTool];
