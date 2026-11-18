import { afterEach, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseTallyImportReply, readTallyCollection, writeTallyVoucher } from "../src/finance/connectors/tally/client";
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

// What TallyPrime answers to an Import Data request that created one voucher. Note <ERRORS>0</ERRORS> in a success.
const TALLY_CREATED = "<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>4127</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>0</ERRORS><CANCELLED>0</CANCELLED><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>";
const TALLY_LINE_ERROR = "<RESPONSE><LINEERROR>Voucher totals do not match! Dr: 100.00 Dr Cr: 90.00 Cr Diff: 10.00 Dr</LINEERROR><CREATED>0</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>0</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>1</ERRORS><CANCELLED>0</CANCELLED><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>";

async function fakeTally(importReply: string = TALLY_CREATED) {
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
        response.end(`<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA>${importReply}</DATA></BODY></ENVELOPE>`);
        return;
      }
      if (body.includes("List of Vouchers")) {
        response.end(`<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER NAME="V1"><REFERENCE>${lastReference}</REFERENCE></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>`);
        return;
      }
      response.end(`<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Demo Company"/><LEDGER NAME="Purchases"/></COLLECTION></DATA></BODY></ENVELOPE>`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.push(server);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  process.env.YORAITO_TALLY_MODE = "http";
  process.env.YORAITO_TALLY_URL = `http://127.0.0.1:${port}`;
  process.env.YORAITO_TALLY_COMPANY = "Demo Company";
  process.env.YORAITO_TALLY_OUTBOX_DIR = temp();
  process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = process.env.YORAITO_TALLY_OUTBOX_DIR;
  return { posted };
}

describe("Tally connector", () => {
  test("reads a collection over the XML gateway", async () => {
    await fakeTally();
    const result = await readTallyCollection({ collection: "companies" });
    expect(result.company).toBe("Demo Company");
    expect(result.records.length).toBeGreaterThan(0);
  });

  test("writes an optional voucher, reads it back, and refuses a duplicate", async () => {
    const { posted } = await fakeTally();
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Approved import", reference: "run-1", lines: [{ ledger: "Purchases", amount: 100 }, { ledger: "Party", amount: -100 }] };
    const first = await writeTallyVoucher({ voucher, idempotencyKey: "run-1" });
    expect(first.ok).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(first).toMatchObject({ confirmed: true, created: 1, altered: 0, voucherId: "4127" });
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
    writeFileSync(join(root, "companies.xml"), `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Demo Company"/></COLLECTION></DATA></BODY></ENVELOPE>`);
    const outbox = join(root, "outbox");
    process.env.YORAITO_TALLY_MODE = "file";
    process.env.YORAITO_TALLY_COMPANY = "Demo Company";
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

  test("a refused import throws with Tally's reason and leaves the key free, so a corrected retry is posted", async () => {
    const { posted } = await fakeTally(TALLY_LINE_ERROR);
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Unbalanced", reference: "bad-1", lines: [{ ledger: "Purchases", amount: 100 }, { ledger: "Party", amount: -90 }] };
    await expect(writeTallyVoucher({ voucher, idempotencyKey: "bad-1" })).rejects.toThrow("Tally rejected the voucher: Voucher totals do not match!");
    await expect(writeTallyVoucher({ voucher, idempotencyKey: "bad-1" })).rejects.toThrow("Tally rejected the voucher");
    expect(posted).toHaveLength(2);
  });

  test("an import that created nothing is a refusal", async () => {
    await fakeTally("<RESPONSE><CREATED>0</CREATED><ALTERED>0</ALTERED><IGNORED>1</IGNORED><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>");
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Ignored", reference: "ign-1", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] };
    await expect(writeTallyVoucher({ voucher, idempotencyKey: "ign-1" })).rejects.toThrow("Tally posted nothing (created 0, altered 0, ignored 1).");
  });

  test("a reply without counters is unconfirmed: the key is kept, so a retry does not post the voucher twice", async () => {
    const { posted } = await fakeTally("<RESPONSE>1</RESPONSE>");
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Unknown", reference: "unk-1", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] };
    await expect(writeTallyVoucher({ voucher, idempotencyKey: "unk-1" })).rejects.toThrow("does not say whether voucher unk-1 was posted");
    const again = await writeTallyVoucher({ voucher, idempotencyKey: "unk-1" });
    expect(again).toMatchObject({ ok: false, duplicate: true, confirmed: false });
    expect(posted).toHaveLength(1);
  });

  test("the write tool settles an unconfirmed voucher by reading it back", async () => {
    await fakeTally("<RESPONSE>1</RESPONSE>");
    const registry = createFinanceToolRegistry();
    const voucher = { date: "2026-11-16", voucherType: "Purchase", narration: "Tool unknown", reference: "unk-2", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] };
    await expect(registry.call("connector.tally.write", { voucher, idempotencyKey: "unk-2" })).rejects.toThrow("does not say whether");
    const settled = await registry.call("connector.tally.write", { voucher, idempotencyKey: "unk-2" }) as { ok: boolean; duplicate: boolean; readBackMatched?: boolean };
    expect(settled).toMatchObject({ ok: true, duplicate: true, readBackMatched: true });
  });

  test("parses Tally's import counters, including the IMPORTRESULT form", () => {
    expect(parseTallyImportReply(TALLY_CREATED)).toEqual({ created: 1, altered: 0, ignored: 0, errors: 0, exceptions: 0, cancelled: 0, voucherId: "4127", lineErrors: [] });
    expect(parseTallyImportReply("<IMPORTRESULT><CREATED>0</CREATED><ALTERED>2</ALTERED><ERRORS>0</ERRORS></IMPORTRESULT>")).toMatchObject({ created: 0, altered: 2 });
    expect(parseTallyImportReply(TALLY_LINE_ERROR)?.lineErrors).toEqual(["Voucher totals do not match! Dr: 100.00 Dr Cr: 90.00 Cr Diff: 10.00 Dr"]);
    expect(parseTallyImportReply("<RESPONSE>1</RESPONSE>")).toBeNull();
  });
});
