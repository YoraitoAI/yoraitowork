import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const sourceSchema = z.object({
  path: z.string().min(1),
  label: z.string().min(1).max(200).optional(),
  /** Where the file came from (for example "bank-portal" or "email"). Recorded in the manifest; default "local-file". */
  system: z.string().min(1).max(60).optional(),
});

function dataRoot(): string {
  return process.env.YORAITO_DATA_DIR?.trim() || "data";
}

/** Hash a file as a stream, so a large export is never held in memory whole. */
async function hashFile(path: string, createHash: typeof import("node:crypto").createHash): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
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
    const { mkdir, copyFile, writeFile, stat, rm } = await import("node:fs/promises");
    const { constants } = await import("node:fs");
    const { join, basename, resolve } = await import("node:path");
    const { createHash, randomBytes } = await import("node:crypto");
    const importedAt = new Date().toISOString();
    // Millisecond time plus a random tail: two snapshots made in the same second never share an id.
    const snapshotId = input.snapshotId ?? `snap_${importedAt.replace(/[-:.TZ]/g, "")}_${randomBytes(3).toString("hex")}`;
    const dir = join(dataRoot(), "snapshots", snapshotId);
    await mkdir(join(dataRoot(), "snapshots"), { recursive: true });
    try {
      await mkdir(dir);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") {
        throw new Error(`Snapshot ${snapshotId} already exists. A snapshot is never overwritten; use a new snapshotId.`);
      }
      throw error;
    }
    try {
      const rawDir = join(dir, "raw");
      await mkdir(rawDir);
      const files: Array<{ name: string; sourceHash: string; bytes: number }> = [];
      const provenance: Array<{ originalPath: string; importedAt: string; sourceSystem: string }> = [];
      for (const [index, source] of input.sourceFiles.entries()) {
        const original = resolve(source.path);
        const name = `${String(index + 1).padStart(2, "0")}-${basename(original)}`;
        const target = join(rawDir, name);
        // Hash the original first, copy it, then hash the copy: the recorded hash is the source's, and a file
        // that changed while it was being copied is caught instead of recorded wrongly.
        const sourceHash = await hashFile(original, createHash);
        await copyFile(original, target, constants.COPYFILE_EXCL);
        if (await hashFile(target, createHash) !== sourceHash) {
          throw new Error(`${basename(original)} changed while it was being copied, so nothing was recorded. Try again once it is no longer being written.`);
        }
        files.push({ name, sourceHash, bytes: (await stat(target)).size });
        provenance.push({ originalPath: original, importedAt, sourceSystem: source.system ?? "local-file" });
      }
      const manifest = {
        schemaVersion: 1,
        snapshotId,
        entity: input.entity,
        period: input.period,
        createdAt: importedAt,
        files: input.sourceFiles.map((source, index) => ({
          name: files[index]!.name,
          label: source.label ?? basename(source.path),
          sourceHash: files[index]!.sourceHash,
          bytes: files[index]!.bytes,
          ...provenance[index]!,
        })),
      };
      const manifestPath = join(dir, "manifest.json");
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600, flag: "wx" });
      return { snapshotId, manifestPath, files };
    } catch (error) {
      // A snapshot that did not complete must not block its own id, or leave half a record behind.
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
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
