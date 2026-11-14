import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { oneDriveItemPath } from "../src/finance/connectors/cloud/client";
import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeCloud } from "../test-support/fake-cloud.mjs";

const envKeys = ["YORAITO_GOOGLE_CLIENT_ID", "YORAITO_GOOGLE_CLIENT_SECRET", "YORAITO_GOOGLE_REFRESH_TOKEN", "YORAITO_GOOGLE_TOKEN_URL", "YORAITO_GOOGLE_API_BASE",
  "YORAITO_MICROSOFT_CLIENT_ID", "YORAITO_MICROSOFT_CLIENT_SECRET", "YORAITO_MICROSOFT_REFRESH_TOKEN", "YORAITO_MICROSOFT_TOKEN_URL", "YORAITO_MICROSOFT_API_BASE"];
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
let server: Awaited<ReturnType<typeof startFakeCloud>>;
let dir: string;

beforeEach(async () => {
  server = await startFakeCloud({ port: 0 });
  dir = mkdtempSync(join(tmpdir(), "yoraito-upload-"));
  for (const provider of ["GOOGLE", "MICROSOFT"]) {
    process.env[`YORAITO_${provider}_CLIENT_ID`] = "id";
    process.env[`YORAITO_${provider}_CLIENT_SECRET`] = "secret";
    process.env[`YORAITO_${provider}_REFRESH_TOKEN`] = "refresh";
    process.env[`YORAITO_${provider}_TOKEN_URL`] = `${server.url}/token`;
  }
  process.env.YORAITO_GOOGLE_API_BASE = `${server.url}/google`;
  process.env.YORAITO_MICROSOFT_API_BASE = `${server.url}/graph`;
});
afterEach(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const file = (name = "pack.xlsx", content = "workbook bytes") => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};
const upload = (input: Record<string, unknown>) =>
  financeTools.call("finance.drive.upload", { connection: { provider: "microsoft" }, ...input }) as Promise<{ id: string; name: string; folder: string; size: number; contentHash: string }>;

describe("OneDrive archive", () => {
  test("saves a new file, never overwrites, and reads it back", async () => {
    const receipt = await upload({ path: file(), folder: "Elite Research/2026-02" });
    expect(receipt).toMatchObject({ name: "pack.xlsx", folder: "Elite Research/2026-02", size: 14 });
    expect(receipt.contentHash).toHaveLength(64);
    expect(server.state.lastUploadConflict).toBe("fail");
    expect(server.state.uploads.get("Elite Research/2026-02/pack.xlsx").bytes.toString()).toBe("workbook bytes");
  });

  test("a name that already exists is an error and nothing changes", async () => {
    await upload({ path: file(), folder: "Close" });
    await expect(upload({ path: file("pack.xlsx", "new content"), folder: "Close" })).rejects.toThrow('"pack.xlsx" already exists in "Close" on OneDrive. Nothing was overwritten');
    expect(server.state.uploads.get("Close/pack.xlsx").bytes.toString()).toBe("workbook bytes");
  });

  test("can save under a different name", async () => {
    const receipt = await upload({ path: file(), folder: "Close", name: "Feb 2026 pack.xlsx" });
    expect(receipt.name).toBe("Feb 2026 pack.xlsx");
    expect(server.state.uploads.has("Close/Feb 2026 pack.xlsx")).toBe(true);
  });

  test("a read-back that differs is an error that names both hashes", async () => {
    server.state.corruptUpload = true;
    await expect(upload({ path: file(), folder: "Close" })).rejects.toThrow("reading it back gave different content");
  });

  test("a missing write scope says what to fix", async () => {
    server.state.denyUpload = true;
    await expect(upload({ path: file(), folder: "Close" })).rejects.toThrow("needs the Files.ReadWrite scope");
  });

  test("Google is refused, and an empty file is refused, before anything is sent", async () => {
    await expect(financeTools.call("finance.drive.upload", { connection: { provider: "google" }, path: file(), folder: "Close" })).rejects.toThrow("OneDrive (Microsoft) only");
    await expect(upload({ path: file("empty.xlsx", ""), folder: "Close" })).rejects.toThrow("The file is empty.");
    expect(server.state.uploadRequests).toBe(0);
  });
});

describe("OneDrive names", () => {
  test("encodes a good path", () => {
    expect(oneDriveItemPath("Elite Research/2026-02", "Feb pack.xlsx")).toEqual({ folder: "Elite Research/2026-02", path: "Elite%20Research/2026-02/Feb%20pack.xlsx" });
  });

  test("names the exact problem and does not clean anything up", () => {
    expect(() => oneDriveItemPath("", "a.xlsx")).toThrow("The folder is empty");
    expect(() => oneDriveItemPath("Close/../Other", "a.xlsx")).toThrow('The folder name ".." is not allowed');
    expect(() => oneDriveItemPath("Close//Feb", "a.xlsx")).toThrow("The folder name is empty");
    expect(() => oneDriveItemPath("Close", "a:b.xlsx")).toThrow('contains ":"');
    expect(() => oneDriveItemPath("Close", "a.xlsx ")).toThrow("cannot start or end with a space");
    expect(() => oneDriveItemPath("Close", "a.")).toThrow("end with a dot");
  });
});
