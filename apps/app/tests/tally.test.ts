import { afterEach, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readTallyCollection, writeTallyVoucher } from "../src/finance/connectors/tally/client";
import { createFinanceToolRegistry } from "../src/finance/tools";

const servers: Server[] = [];
const roots: string[] = [];
const keys = ["YORAITO_TALLY_MODE", "YORAITO_TALLY_URL", "YORAITO_TALLY_COMPANY", "YORAITO_TALLY_XML_DIR", "YORAITO_TALLY_OUTBOX_DIR", "YORAITO_TALLY_IDEMPOTENCY_DIR"] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});

function temp() { const root = mkdtempSync(join(tmpdir(), "yoraito-tally-")); roots.push(root); return root; }

async function fakeTally() {
  const posted: string[] = [];
  let lastReference = "";
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      response.setHeader("Content-Type", "text/xml");
      if (body.includes("Import Data")) {
        posted.push(body);
        const reference = /<REFERENCE>([^<]+)<\/REFERENCE>/.exec(body)?.[1] ?? "";
        lastReference = reference;
        response.end(`<ENVELOPE><BODY><DATA><IMPORTDATA><RESPONSE>1</RESPONSE></IMPORTDATA></DATA></BODY></ENVELOPE>`.replace("<IMPORTDATA>", `<IMPORTDATA><VOUCHER NAME="V1"><REFERENCE>${reference}</REFERENCE></VOUCHER>`));
        return;
      }
      if (body.includes("List of Vouchers")) {
        response.end(`<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER NAME="V1"><REFERENCE>${lastReference}</REFERENCE></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>`);
        return;
      }
      response.end(`<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Ambu India"/><LEDGER NAME="Purchases"/></COLLECTION></DATA></BODY></ENVELOPE>`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.push(server);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  process.env.YORAITO_TALLY_MODE = "http";
  process.env.YORAITO_TALLY_URL = `http://127.0.0.1:${port}`;
  process.env.YORAITO_TALLY_COMPANY = "Ambu India";
  process.env.YORAITO_TALLY_OUTBOX_DIR = temp();
  process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = process.env.YORAITO_TALLY_OUTBOX_DIR;
  return { posted };
}

describe("Tally connector", () => {
  test("reads a collection over the XML gateway", async () => {
    await fakeTally();
    const result = await readTallyCollection({ collection: "companies" });
    expect(result.company).toBe("Ambu India");
    expect(result.records.length).toBeGreaterThan(0);
  });

  test("writes an optional voucher, reads it back, and refuses a duplicate", async () => {
    const { posted } = await fakeTally();
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Approved import", reference: "run-1", lines: [{ ledger: "Purchases", amount: 100 }, { ledger: "Party", amount: -100 }] };
    const first = await writeTallyVoucher({ voucher, idempotencyKey: "run-1" });
    expect(first.ok).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("<ISOPTIONAL>Yes</ISOPTIONAL>");
    const second = await writeTallyVoucher({ voucher, idempotencyKey: "run-1" });
    expect(second.duplicate).toBe(true);
    expect(posted).toHaveLength(1);
  });

  test("the Tally write tool confirms the voucher by read-back", async () => {
    await fakeTally();
    const registry = createFinanceToolRegistry();
    const result = await registry.call("connector.tally.write", {
      voucher: { date: "2026-11-16", voucherType: "Purchase", narration: "Tool write", reference: "tool-1", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] },
      idempotencyKey: "tool-1",
    }) as { ok: boolean; readBackMatched?: boolean };
    expect(result.ok).toBe(true);
    expect(result.readBackMatched).toBe(true);
  });

  test("file mode reads exported XML and writes a voucher XML file", async () => {
    const root = temp();
    writeFileSync(join(root, "companies.xml"), `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Ambu India"/></COLLECTION></DATA></BODY></ENVELOPE>`);
    const outbox = join(root, "outbox");
    process.env.YORAITO_TALLY_MODE = "file";
    process.env.YORAITO_TALLY_COMPANY = "Ambu India";
    process.env.YORAITO_TALLY_XML_DIR = root;
    process.env.YORAITO_TALLY_OUTBOX_DIR = outbox;
    process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
    const read = await readTallyCollection({ collection: "companies" });
    expect(read.records.length).toBeGreaterThan(0);
    const write = await writeTallyVoucher({
      voucher: { date: "2026-11-16", voucherType: "Purchase", narration: "File mode", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] },
      idempotencyKey: "file-1",
    });
    expect(write.mode).toBe("file");
    expect(write.path && readFileSync(write.path, "utf8")).toContain("<ISOPTIONAL>Yes</ISOPTIONAL>");
  });
});
