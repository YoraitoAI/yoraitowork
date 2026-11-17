import type { CloudClient, CloudDriveChange } from "../connectors/cloud/client";
import type { SourceItem, SourceSyncResult, SourceSyncStore } from "./types";

function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+$/, "file") || "file";
}

async function hashBytes(bytes: Uint8Array): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

export async function syncCloudDrive(input: {
  client: CloudClient;
  store: SourceSyncStore;
  cacheDir: string;
  connectionId: string;
  scopeId: string;
  folderId?: string;
  cursor?: string;
}): Promise<SourceSyncResult> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const previous = await input.store.get(input.connectionId, input.scopeId);
  const result = await input.client.syncDriveChanges({ folderId: input.folderId, cursor: input.cursor ?? previous?.cursor });
  const items: SourceItem[] = [];
  const added: SourceItem[] = [];
  const changed: SourceItem[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];
  let unchanged = 0;
  for (const change of result.changes) {
    if (change.deleted) continue;
    if (change.isFolder) continue;
    if (change.mimeType?.startsWith("application/vnd.google-apps")) {
      skipped.push({ path: change.name, reason: "Google-native document has no downloadable file." });
      continue;
    }
    try {
      const file = await input.client.readDriveFile(change.id);
      if (!file.contentBase64) throw new Error("The cloud provider returned no file content.");
      const bytes = Uint8Array.from(Buffer.from(file.contentBase64, "base64"));
      const contentHash = await hashBytes(bytes);
      const previousItem = previous?.items[change.id];
      const path = join(input.cacheDir, input.connectionId, safeName(input.scopeId), safeName(file.name));
      await mkdir(join(input.cacheDir, input.connectionId, safeName(input.scopeId)), { recursive: true });
      await writeFile(path, bytes);
      const item: SourceItem = {
        connectionId: input.connectionId,
        scopeId: input.scopeId,
        itemId: change.id,
        path: file.name,
        contentHash,
        mimeType: file.mimeType,
        size: bytes.byteLength,
        modifiedAt: file.modifiedTime,
        localPath: path,
      };
      items.push(item);
      if (!previousItem) added.push(item);
      else if (previousItem.contentHash !== contentHash) changed.push(item);
      else unchanged += 1;
    } catch (error) {
      skipped.push({ path: change.name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const seen = new Set(items.map((item) => item.itemId));
  const removed = Object.values(previous?.items ?? {}).filter((item) => !seen.has(item.itemId) || result.changes.some((change) => change.id === item.itemId && change.deleted));
  const state = {
    connectionId: input.connectionId,
    scopeId: input.scopeId,
    cursor: result.cursor ?? previous?.cursor,
    lastSyncAt: new Date().toISOString(),
    status: (skipped.length ? "failed" : "ok") as "ok" | "failed",
    ...(skipped.length ? { error: `${skipped.length} item${skipped.length === 1 ? "" : "s"} could not be read.` } : {}),
    items: Object.fromEntries(items.map((item) => [item.itemId, item])),
  };
  await input.store.save(state);
  return { connectionId: input.connectionId, scopeId: input.scopeId, items, added, changed, unchanged, removed, skipped, state };
}

export function isDeletedDriveChange(change: CloudDriveChange): boolean {
  return change.deleted;
}

export async function syncEmailAttachments(input: {
  client: CloudClient;
  store: SourceSyncStore;
  cacheDir: string;
  connectionId: string;
  scopeId: string;
  query: string;
  limit?: number;
}): Promise<SourceSyncResult> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const previous = await input.store.get(input.connectionId, input.scopeId);
  const messages = await input.client.searchEmail(input.query, input.limit ?? 25);
  const items: SourceItem[] = [];
  const added: SourceItem[] = [];
  const changed: SourceItem[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];
  let unchanged = 0;
  for (const summary of messages) {
    try {
      const message = await input.client.readEmail(summary.id);
      for (const attachment of message.attachments ?? []) {
        try {
          const file = await input.client.downloadAttachment(message.id, attachment.id);
          const bytes = Uint8Array.from(Buffer.from(file.base64, "base64"));
          const contentHash = await hashBytes(bytes);
          const itemId = `${message.id}:${attachment.id}`;
          const previousItem = previous?.items[itemId];
          const directory = join(input.cacheDir, input.connectionId, safeName(input.scopeId));
          const path = join(directory, safeName(file.name));
          await mkdir(directory, { recursive: true });
          await writeFile(path, bytes);
          const item: SourceItem = {
            connectionId: input.connectionId,
            scopeId: input.scopeId,
            itemId,
            path: file.name,
            contentHash,
            mimeType: file.mimeType,
            size: bytes.byteLength,
            modifiedAt: message.date,
            localPath: path,
          };
          items.push(item);
          if (!previousItem) added.push(item);
          else if (previousItem.contentHash !== contentHash) changed.push(item);
          else unchanged += 1;
        } catch (error) {
          skipped.push({ path: `${message.id}/${attachment.name}`, reason: error instanceof Error ? error.message : String(error) });
        }
      }
    } catch (error) {
      skipped.push({ path: summary.subject ?? summary.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const seen = new Set(items.map((item) => item.itemId));
  const removed = Object.values(previous?.items ?? {}).filter((item) => !seen.has(item.itemId));
  const state = {
    connectionId: input.connectionId,
    scopeId: input.scopeId,
    lastSyncAt: new Date().toISOString(),
    status: (skipped.length ? "failed" : "ok") as "ok" | "failed",
    ...(skipped.length ? { error: `${skipped.length} attachment${skipped.length === 1 ? "" : "s"} could not be read.` } : {}),
    items: Object.fromEntries(items.map((item) => [item.itemId, item])),
  };
  await input.store.save(state);
  return { connectionId: input.connectionId, scopeId: input.scopeId, items, added, changed, unchanged, removed, skipped, state };
}
