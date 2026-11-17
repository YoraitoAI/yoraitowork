import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CloudClient } from "../src/finance/connectors/cloud/client";
import { syncCloudDrive, syncEmailAttachments } from "../src/finance/sources/cloud";
import { MemorySourceSyncStore } from "../src/finance/sources";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function root() {
  const directory = mkdtempSync(join(tmpdir(), "yoraito-cloud-source-"));
  roots.push(directory);
  return directory;
}

describe("cloud source sync", () => {
  test("downloads changed drive files and records a cursor", async () => {
    const cacheDir = root();
    let bytes = "hello";
    const client = {
      syncDriveChanges: async () => ({ cursor: "cursor-1", changes: [{ id: "f1", name: "ledger.csv", deleted: false, isFolder: false, mimeType: "text/csv" }] }),
      readDriveFile: async () => ({ id: "f1", name: "ledger.csv", mimeType: "text/csv", size: bytes.length, contentBase64: Buffer.from(bytes).toString("base64") }),
    } as unknown as CloudClient;
    const store = new MemorySourceSyncStore();
    const first = await syncCloudDrive({ client, store, cacheDir, connectionId: "microsoft", scopeId: "drive" });
    expect(first.added).toHaveLength(1);
    expect(first.state.cursor).toBe("cursor-1");
    bytes = "hello again";
    const second = await syncCloudDrive({ client, store, cacheDir, connectionId: "microsoft", scopeId: "drive" });
    expect(second.changed).toHaveLength(1);
    expect(second.unchanged).toBe(0);
  });

  test("downloads email attachments and dedupes by content", async () => {
    const cacheDir = root();
    const client = {
      searchEmail: async () => [{ id: "m1", subject: "Invoice", attachments: [{ id: "a1", name: "invoice.pdf" }] }],
      readEmail: async () => ({ id: "m1", subject: "Invoice", attachments: [{ id: "a1", name: "invoice.pdf" }] }),
      downloadAttachment: async () => ({ name: "invoice.pdf", mimeType: "application/pdf", size: 5, base64: Buffer.from("%PDF-").toString("base64"), sha256: "x" }),
    } as unknown as CloudClient;
    const store = new MemorySourceSyncStore();
    const first = await syncEmailAttachments({ client, store, cacheDir, connectionId: "google", scopeId: "invoices", query: "invoice" });
    expect(first.added).toHaveLength(1);
    const second = await syncEmailAttachments({ client, store, cacheDir, connectionId: "google", scopeId: "invoices", query: "invoice" });
    expect(second.unchanged).toBe(1);
    expect(second.added).toHaveLength(0);
  });
});
