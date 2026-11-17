import { z } from "zod";

import { defineFinanceTool, type FinanceTool, type FinanceToolRegistry } from "../tools/registry";
import { createCloudClient } from "../connectors/cloud/client";
import { syncCloudDrive, syncEmailAttachments } from "../sources/cloud";
import { MemorySourceSyncStore } from "../sources/store";
import type { SourceSyncStore } from "../sources/types";
import type { SourceItem, SourceSyncResult, SourceSyncState } from "../sources/types";

const sourceItemSchema = z.object({
  connectionId: z.string(),
  scopeId: z.string(),
  itemId: z.string(),
  path: z.string(),
  contentHash: z.string(),
  mimeType: z.string().optional(),
  size: z.number().optional(),
  modifiedAt: z.string().optional(),
  localPath: z.string().optional(),
  snapshotId: z.string().optional(),
});

const syncStateSchema = z.object({
  connectionId: z.string(),
  scopeId: z.string(),
  cursor: z.string().optional(),
  lastSyncAt: z.string().optional(),
  status: z.enum(["idle", "running", "ok", "failed"]),
  error: z.string().optional(),
  items: z.record(z.string(), sourceItemSchema),
});

const syncResultSchema = z.object({
  connectionId: z.string(),
  scopeId: z.string(),
  items: z.array(sourceItemSchema),
  added: z.array(sourceItemSchema),
  changed: z.array(sourceItemSchema),
  unchanged: z.number().int().nonnegative(),
  removed: z.array(sourceItemSchema),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
  state: syncStateSchema,
});

const MIME: Record<string, string> = {
  ".csv": "text/csv",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".html": "text/html",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".tsv": "text/tab-separated-values",
  ".txt": "text/plain",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xml": "application/xml",
  ".zip": "application/zip",
};

const TEMP_FILE = /(?:^|\/)(?:~\$|\.~|\.DS_Store$|Thumbs\.db$)|\.(?:tmp|part|crdownload|download)$/i;

export function sourceMimeType(path: string): string | undefined {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? MIME[lower.slice(dot)] : undefined;
}

async function listLocalFiles(root: string, recursive: boolean, extensions: Set<string>, maxFiles: number): Promise<string[]> {
  const { readdir, stat } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const files: string[] = [];
  const visit = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.name.startsWith(".") || TEMP_FILE.test(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) await visit(path);
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase();
      if (extensions.size && !extensions.has(extension)) continue;
      const info = await stat(path);
      if (info.size > 0) files.push(path);
    }
  };
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error("The source path is not a folder.");
  await visit(root);
  return files;
}

async function hashFile(path: string, maxBytes: number): Promise<{ hash: string; size: number; modifiedAt: string }> {
  const { createHash } = await import("node:crypto");
  const { readFile, stat } = await import("node:fs/promises");
  const before = await stat(path);
  if (before.size > maxBytes) throw new Error(`File is ${before.size} bytes; the source limit is ${maxBytes}.`);
  const bytes = await readFile(path);
  const after = await stat(path);
  if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("File was still being written. It was skipped this run.");
  return {
    hash: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
    modifiedAt: new Date(after.mtimeMs).toISOString(),
  };
}

export function createSourceTools(registry: FinanceToolRegistry, options: { store?: SourceSyncStore; cacheDir?: string } = {}): FinanceTool[] {
  const store = options.store ?? new MemorySourceSyncStore();
  const cacheDir = options.cacheDir ?? process.env.YORAITO_SOURCE_CACHE_DIR?.trim() ?? "";

  const sync = defineFinanceTool({
    name: "source.sync",
    title: "Sync a source folder",
    description: "Scan a local folder or network share and return new or changed files with a SHA-256 content hash. Unchanged files are skipped by hash, and files still being written are skipped. Read-only. Use this before extraction so a flow processes only new source files.",
    category: "data",
    sideEffect: "read",
    exposure: "internal",
    inputSchema: z.object({
      path: z.string().min(1),
      connectionId: z.string().min(1).default("local-folder"),
      scopeId: z.string().optional(),
      recursive: z.boolean().default(true),
      extensions: z.array(z.string()).optional(),
      maxFiles: z.number().int().positive().max(10_000).default(1_000),
      maxBytes: z.number().int().positive().max(2_000_000_000).default(200 * 1024 * 1024),
      force: z.boolean().default(false),
    }),
    outputSchema: syncResultSchema,
    async run(input) {
      const { resolve, relative } = await import("node:path");
      const root = resolve(input.path);
      const scopeId = input.scopeId?.trim() || root;
      const previous = await store.get(input.connectionId, scopeId);
      const extensions = new Set((input.extensions ?? []).map((extension) => extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`));
      const paths = await listLocalFiles(root, input.recursive, extensions, input.maxFiles);
      const items: SourceItem[] = [];
      const added: SourceItem[] = [];
      const changed: SourceItem[] = [];
      const skipped: Array<{ path: string; reason: string }> = [];
      let unchanged = 0;
      for (const path of paths) {
        try {
          const hashed = await hashFile(path, input.maxBytes);
          const relativePath = relative(root, path).replace(/\\/g, "/");
          const previousItem = previous?.items[relativePath];
          const item: SourceItem = {
            connectionId: input.connectionId,
            scopeId,
            itemId: relativePath,
            path: relativePath,
            contentHash: hashed.hash,
            mimeType: sourceMimeType(path),
            size: hashed.size,
            modifiedAt: hashed.modifiedAt,
            localPath: path,
          };
          items.push(item);
          if (!previousItem) added.push(item);
          else if (previousItem.contentHash !== item.contentHash || input.force) changed.push(item);
          else unchanged += 1;
        } catch (error) {
          skipped.push({ path: relative(root, path), reason: error instanceof Error ? error.message : String(error) });
        }
      }
      const seen = new Set(items.map((item) => item.itemId));
      const removed = Object.values(previous?.items ?? {}).filter((item) => !seen.has(item.itemId));
      const state: SourceSyncState = {
        connectionId: input.connectionId,
        scopeId,
        lastSyncAt: new Date().toISOString(),
        status: skipped.length ? "failed" : "ok",
        ...(skipped.length ? { error: `${skipped.length} file${skipped.length === 1 ? "" : "s"} could not be read.` } : {}),
        items: Object.fromEntries(items.map((item) => [item.itemId, item])),
      };
      await store.save(state);
      const result: SourceSyncResult = { connectionId: input.connectionId, scopeId, items, added, changed, unchanged, removed, skipped, state };
      return result;
    },
  });


  const syncCloud = defineFinanceTool({
    name: "source.sync_cloud",
    title: "Sync a cloud drive",
    description: "Read changed files from Microsoft OneDrive/SharePoint or Google Drive using a delta cursor, download them to the local source cache, and return new or changed files. Read-only on the cloud provider. The connection must be configured.",
    category: "data",
    sideEffect: "network",
    exposure: "internal",
    inputSchema: z.object({
      provider: z.enum(["google", "microsoft"]),
      connectionId: z.string().min(1).default("cloud-drive"),
      scopeId: z.string().min(1).default("drive"),
      folderId: z.string().optional(),
      cursor: z.string().optional(),
    }),
    outputSchema: syncResultSchema,
    async run(input) {
      if (!cacheDir) throw new Error("Cloud source cache is not configured. Set YORAITO_SOURCE_CACHE_DIR.");
      return syncCloudDrive({
        client: createCloudClient({ provider: input.provider }),
        store,
        cacheDir,
        connectionId: input.connectionId,
        scopeId: input.scopeId,
        folderId: input.folderId,
        cursor: input.cursor,
      });
    },
  });

  const syncEmail = defineFinanceTool({
    name: "source.sync_email",
    title: "Sync email attachments",
    description: "Search Gmail or Outlook and download matching attachments to the local source cache. Read-only on the mailbox. The connection must be configured.",
    category: "data",
    sideEffect: "network",
    exposure: "internal",
    inputSchema: z.object({
      provider: z.enum(["google", "microsoft"]),
      connectionId: z.string().min(1).default("email"),
      scopeId: z.string().min(1).default("invoice-attachments"),
      query: z.string().min(1),
      limit: z.number().int().min(1).max(25).default(10),
    }),
    outputSchema: syncResultSchema,
    async run(input) {
      if (!cacheDir) throw new Error("Cloud source cache is not configured. Set YORAITO_SOURCE_CACHE_DIR.");
      return syncEmailAttachments({
        client: createCloudClient({ provider: input.provider }),
        store,
        cacheDir,
        connectionId: input.connectionId,
        scopeId: input.scopeId,
        query: input.query,
        limit: input.limit,
      });
    },
  });

  const list = defineFinanceTool({
    name: "source.list",
    title: "List synced sources",
    description: "List the source sync states saved on this computer, including the cursor, last sync time, item count, and last error. Read-only.",
    category: "data",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({}),
    outputSchema: z.array(syncStateSchema.extend({ itemCount: z.number().int().nonnegative() })),
    async run() {
      return (await store.list()).map((state) => ({ ...state, itemCount: Object.keys(state.items).length }));
    },
  });

  return [sync, syncCloud, syncEmail, list];
}
