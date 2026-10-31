import { afterEach, describe, expect, test } from "bun:test";

import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeCloud } from "../test-support/fake-cloud.mjs";

const servers: Array<{ close: () => Promise<void> }> = [];
const envKeys = [
  "YORAITO_GOOGLE_CLIENT_ID", "YORAITO_GOOGLE_CLIENT_SECRET", "YORAITO_GOOGLE_REFRESH_TOKEN",
  "YORAITO_GOOGLE_TOKEN_URL", "YORAITO_GOOGLE_API_BASE",
  "YORAITO_MICROSOFT_CLIENT_ID", "YORAITO_MICROSOFT_CLIENT_SECRET", "YORAITO_MICROSOFT_REFRESH_TOKEN",
  "YORAITO_MICROSOFT_TOKEN_URL", "YORAITO_MICROSOFT_API_BASE",
];
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

async function fake() {
  const server = await startFakeCloud({ port: 0 });
  servers.push(server);
  process.env.YORAITO_GOOGLE_CLIENT_ID = "gid";
  process.env.YORAITO_GOOGLE_CLIENT_SECRET = "gsecret";
  process.env.YORAITO_GOOGLE_REFRESH_TOKEN = "grefresh";
  process.env.YORAITO_GOOGLE_TOKEN_URL = `${server.url}/token`;
  process.env.YORAITO_GOOGLE_API_BASE = `${server.url}/google`;
  process.env.YORAITO_MICROSOFT_CLIENT_ID = "mid";
  process.env.YORAITO_MICROSOFT_CLIENT_SECRET = "msecret";
  process.env.YORAITO_MICROSOFT_REFRESH_TOKEN = "mrefresh";
  process.env.YORAITO_MICROSOFT_TOKEN_URL = `${server.url}/token`;
  process.env.YORAITO_MICROSOFT_API_BASE = `${server.url}/graph`;
  return server;
}

describe("MIT cloud connectors", () => {
  test("searches and reads Gmail with attachment metadata and hash", async () => {
    const server = await fake();
    const search = await financeTools.call("finance.email.search", { connection: { provider: "google" }, query: "invoice" }) as Array<{ id: string; subject?: string }>;
    expect(search[0]).toMatchObject({ id: "m1", subject: "Invoice 1042" });
    const read = await financeTools.call("finance.email.read", { connection: { provider: "google" }, id: "m1" }) as { bodyText?: string; attachments?: Array<{ name: string }> };
    expect(read.bodyText).toContain("Hello from Gmail");
    expect(read.attachments?.[0]?.name).toBe("invoice.pdf");
    const attachment = await financeTools.call("finance.email.attachment", { connection: { provider: "google" }, messageId: "m1", attachmentId: "a1" }) as { base64: string; sha256: string };
    expect(attachment.base64).toBe("aGVsbG8=");
    expect(attachment.sha256).toHaveLength(64);
    expect(server.state.tokenRequests).toBeGreaterThan(0);
  });

  test("searches and reads Google Drive", async () => {
    await fake();
    const search = await financeTools.call("finance.drive.search", { connection: { provider: "google" }, query: "ledger" }) as Array<{ id: string; name: string }>;
    expect(search[0]).toMatchObject({ id: "f1", name: "ledger.xlsx" });
    const file = await financeTools.call("finance.drive.read", { connection: { provider: "google" }, id: "f1" }) as { contentBase64: string; contentHash: string };
    expect(file.contentBase64).toBe("aGVsbG8gZHJpdmU=");
    expect(file.contentHash).toHaveLength(64);
  });

  test("searches and reads Outlook and OneDrive", async () => {
    await fake();
    const email = await financeTools.call("finance.email.search", { connection: { provider: "microsoft" }, query: "invoice" }) as Array<{ subject?: string; from?: string }>;
    expect(email[0]).toMatchObject({ subject: "Invoice 1042", from: "vendor@example.com" });
    const read = await financeTools.call("finance.email.read", { connection: { provider: "microsoft" }, id: "m1" }) as { bodyText?: string; attachments?: Array<{ name: string }> };
    expect(read.bodyText).toContain("Hello from Outlook");
    expect(read.attachments?.[0]?.name).toBe("invoice.pdf");
    const drive = await financeTools.call("finance.drive.search", { connection: { provider: "microsoft" }, query: "ledger" }) as Array<{ name: string }>;
    expect(drive[0]?.name).toBe("ledger.xlsx");
    const file = await financeTools.call("finance.drive.read", { connection: { provider: "microsoft" }, id: "f1" }) as { contentBase64: string };
    expect(file.contentBase64).toBe("aGVsbG8gZHJpdmU=");
  });

  test("fails closed without credentials", async () => {
    await expect(financeTools.call("finance.email.search", { connection: { provider: "google" }, query: "invoice" })).rejects.toMatchObject({ code: "auth" });
  });
});
