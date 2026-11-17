import { afterEach, describe, expect, test } from "bun:test";

import { createCloudClient } from "../src/finance/connectors/cloud/client";

const saved = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("YORAITO_GOOGLE_") || key.startsWith("YORAITO_MICROSOFT_")));
afterEach(() => {
  for (const key of Object.keys(process.env)) if ((key.startsWith("YORAITO_GOOGLE_") || key.startsWith("YORAITO_MICROSOFT_")) && !(key in saved)) delete process.env[key];
  for (const [key, value] of Object.entries(saved)) process.env[key] = value;
});

function configure(provider: "google" | "microsoft") {
  const prefix = `YORAITO_${provider.toUpperCase()}`;
  process.env[`${prefix}_CLIENT_ID`] = "id";
  process.env[`${prefix}_CLIENT_SECRET`] = "secret";
  process.env[`${prefix}_REFRESH_TOKEN`] = "refresh";
  process.env[`${prefix}_TOKEN_URL`] = "https://auth.example/token";
  process.env[`${prefix}_API_BASE`] = "https://api.example";
}

describe("cloud drive delta", () => {
  test("maps Microsoft Graph delta changes and keeps the delta link", async () => {
    configure("microsoft");
    const calls: string[] = [];
    const client = createCloudClient({ provider: "microsoft" }, (async (url: string | URL | Request) => {
      const href = String(url);
      calls.push(href);
      if (href.includes("/token")) return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify({
        value: [
          { id: "f1", name: "ledger.xlsx", file: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, size: 12, lastModifiedDateTime: "2026-11-01T00:00:00Z" },
          { id: "f2", name: "old.xlsx", deleted: true },
          { id: "d1", name: "Invoices", folder: {} },
        ],
        "@odata.deltaLink": "https://api.example/v1.0/me/drive/root/delta?token=next",
      }), { status: 200 });
    }) as typeof fetch);
    const result = await client.syncDriveChanges();
    expect(result.cursor).toContain("token=next");
    expect(result.changes).toEqual([
      expect.objectContaining({ id: "f1", name: "ledger.xlsx", deleted: false, isFolder: false }),
      expect.objectContaining({ id: "f2", deleted: true }),
      expect.objectContaining({ id: "d1", isFolder: true }),
    ]);
    expect(calls.some((call) => call.includes("/root/delta"))).toBe(true);
  });

  test("starts Google Drive from a page token and maps removed files", async () => {
    configure("google");
    const calls: string[] = [];
    const client = createCloudClient({ provider: "google" }, (async (url: string | URL | Request) => {
      const href = String(url);
      calls.push(href);
      if (href.includes("/token")) return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }), { status: 200 });
      if (href.includes("/changes/startPageToken")) return new Response(JSON.stringify({ startPageToken: "start" }), { status: 200 });
      return new Response(JSON.stringify({
        newStartPageToken: "next",
        changes: [
          { fileId: "f1", file: { id: "f1", name: "ledger.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: "12" } },
          { fileId: "f2", removed: true },
        ],
      }), { status: 200 });
    }) as typeof fetch);
    const result = await client.syncDriveChanges();
    expect(result.cursor).toBe("next");
    expect(result.changes).toEqual([
      expect.objectContaining({ id: "f1", name: "ledger.xlsx", deleted: false }),
      expect.objectContaining({ id: "f2", deleted: true }),
    ]);
    expect(calls.some((call) => call.includes("pageToken=start"))).toBe(true);
  });
});
