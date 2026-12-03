import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { parseTallyImportReply, readTallyCollection, tallyConnectorEnvironment, setTallyConnection, tallyConfigFromEnv, resolveTallyCommand, writeTallyVoucher } from "../src/finance/connectors/tally/client";
import { createFinanceToolRegistry } from "../src/finance/tools";

// YoraitoWork reaches TallyPrime through yoraito-core's tally_* MCP tools. This fake answers those tools the way
// yoraito-core does (its own tests cover TallyPrime itself); the names and numbers are made up.

const roots: string[] = [];
const keys = ["YORAITO_TALLY_MODE", "YORAITO_TALLY_URL", "YORAITO_TALLY_COMPANY", "YORAITO_TALLY_XML_DIR", "YORAITO_TALLY_OUTBOX_DIR", "YORAITO_TALLY_IDEMPOTENCY_DIR", "YORAITO_TALLY_MCP_COMMAND", "YORAITO_TALLY_MCP_ARGS", "YORAITO_TALLY_ALLOW_LAN", "YORAITO_TALLY_ALLOWED_COMMANDS"] as const;
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterEach(() => {
  setTallyConnection(undefined);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});

type Call = { name: string; args: Record<string, any> };
type ImportAnswer = { confirmed: boolean } | { error: string } | { raw: Record<string, unknown> };

async function fakeConnector(importAnswer: ImportAnswer = { confirmed: true }, capabilities?: Record<string, unknown>) {
  const calls: Call[] = [];
  let lastReference = "";
  const answer = (name: string, args: Record<string, any>): Record<string, unknown> => {
    switch (name) {
      case "tally_companies": return { companies: [{ name: "Demo Company", books_from: "2024-04-01", currency: "INR" }] };
      case "tally_godowns": return { godowns: [{ name: "Bonded", parent: "Primary", external: false }] };
      case "tally_stock_items": return { stock_items: [{ name: "Mask Size 5", aliases: ["M-500"], closing_quantity: "300" }] };
      case "tally_batches": return { batches: (args.items as string[]).map((item) => ({ item, batch: "B1", godown: "Bonded", closing_quantity: "80", expiry: "2029-03-30" })) };
      case "tally_collection": return { object_type: args.object_type, records: [{ name: "Purchases" }] };
      case "tally_vouchers": return { vouchers: [
        { date: args.start, voucher_type: "Purchase", reference: lastReference, lines: [] },
        { date: args.start, voucher_type: "Sales Order", reference: "SO-1", lines: [] },
      ] };
      case "tally_capabilities": {
        if (!capabilities) throw new Error(`unknown tool ${name}`);
        return capabilities;
      }
      case "tally_import_voucher": {
        if ("error" in importAnswer) throw new Error(importAnswer.error);
        lastReference = args.voucher.reference;
        if ("raw" in importAnswer) return importAnswer.raw;
        return importAnswer.confirmed
          ? { confirmed: true, created: 1, altered: 0, voucher_id: "4127", optional: args.voucher.optional }
          : { confirmed: false, created: 0, altered: 0, voucher_id: null };
      }
      default: throw new Error(`unknown tool ${name}`);
    }
  };
  setTallyConnection(async () => {
    const server = new Server({ name: "fake-tally", version: "1" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const args = (request.params.arguments ?? {}) as Record<string, any>;
      calls.push({ name: request.params.name, args });
      try {
        return { content: [{ type: "text", text: JSON.stringify(answer(request.params.name, args)) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: `Error executing tool ${request.params.name}: ${(error as Error).message}` }] };
      }
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(clientSide);
    return client;
  });
  process.env.YORAITO_TALLY_COMPANY = "Demo Company";
  const root = mkdtempSync(join(tmpdir(), "yoraito-tally-"));
  roots.push(root);
  process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
  return { calls, imports: () => calls.filter((call) => call.name === "tally_import_voucher") };
}

const voucher = (reference: string) => ({ date: "2026-11-16", voucherType: "Purchase", narration: "Approved import", reference, lines: [{ ledger: "Purchases", amount: 100 }, { ledger: "Party", amount: -100 }] });

describe("Tally through yoraito-core's connector", () => {
  test("reads companies, masters, inventory and vouchers through the tally_* tools", async () => {
    const { calls } = await fakeConnector();
    expect((await readTallyCollection({ collection: "companies" })).records).toEqual([{ name: "Demo Company", books_from: "2024-04-01", currency: "INR" }]);
    expect((await readTallyCollection({ collection: "godowns" })).records[0]).toMatchObject({ name: "Bonded" });
    expect((await readTallyCollection({ collection: "stock-items" })).records[0]).toMatchObject({ aliases: ["M-500"] });
    expect((await readTallyCollection({ collection: "batches", items: ["Mask Size 5"] })).records[0]).toMatchObject({ batch: "B1", expiry: "2029-03-30" });
    expect((await readTallyCollection({ collection: "ledgers" })).records).toEqual([{ name: "Purchases" }]);
    const orders = await readTallyCollection({ collection: "sales-orders", from: "2026-11-01", to: "2026-11-30" });
    expect(orders.records.map((record) => record.reference)).toEqual(["SO-1"]);
    expect(calls.find((call) => call.name === "tally_collection")?.args).toMatchObject({ object_type: "Ledger", company: "Demo Company" });
    expect(calls.find((call) => call.name === "tally_vouchers")?.args).toMatchObject({ start: "2026-11-01", end: "2026-11-30" });
  });

  test("says what a read needs instead of asking TallyPrime for nothing", async () => {
    await fakeConnector();
    await expect(readTallyCollection({ collection: "batches" })).rejects.toThrow("Reading batches needs the stock items");
    await expect(readTallyCollection({ collection: "vouchers" })).rejects.toThrow("needs a period");
    await expect(readTallyCollection({ collection: "price-levels" })).rejects.toThrow("not read in http mode yet");
    await expect(readTallyCollection({ collection: "nope" })).rejects.toThrow("Unknown Tally collection");
  });

  test("posts an optional voucher in Tally's sign convention, keeps the key, and refuses a duplicate", async () => {
    const { imports } = await fakeConnector();
    const first = await writeTallyVoucher({ voucher: voucher("run-1"), idempotencyKey: "run-1" });
    expect(first).toMatchObject({ ok: true, duplicate: false, mode: "http", confirmed: true, created: 1, altered: 0, voucherId: "4127" });
    // As before this change, a negative amount is a debit (Tally's import convention).
    expect(imports()[0]!.args.voucher).toEqual({
      date: "2026-11-16", voucher_type: "Purchase", narration: "Approved import", reference: "run-1", optional: true,
      lines: [{ ledger: "Purchases", amount: 100, is_deemed_positive: false }, { ledger: "Party", amount: 100, is_deemed_positive: true }],
    });
    const second = await writeTallyVoucher({ voucher: voucher("run-1"), idempotencyKey: "run-1" });
    expect(second.duplicate).toBe(true);
    expect(imports()).toHaveLength(1);
  });

  test("the write tool confirms the voucher by read-back", async () => {
    await fakeConnector();
    const result = await createFinanceToolRegistry().call("connector.tally.write", { voucher: voucher("tool-1"), idempotencyKey: "tool-1" }) as { ok: boolean; readBackMatched?: boolean };
    expect(result).toMatchObject({ ok: true, readBackMatched: true });
  });

  test("a refusal throws with the connector's reason and leaves the key free, so a corrected retry is posted", async () => {
    const { imports } = await fakeConnector({ error: "TallyPrime refused the voucher: Voucher totals do not match!" });
    await expect(writeTallyVoucher({ voucher: voucher("bad-1"), idempotencyKey: "bad-1" })).rejects.toThrow("Tally rejected the voucher: Voucher totals do not match!");
    await expect(writeTallyVoucher({ voucher: voucher("bad-1"), idempotencyKey: "bad-1" })).rejects.toThrow("Tally rejected the voucher");
    expect(imports()).toHaveLength(2);
  });

  test("an unconfirmed import keeps the key, so a retry does not post the voucher twice; the write tool settles it by read-back", async () => {
    const { imports } = await fakeConnector({ confirmed: false });
    await expect(writeTallyVoucher({ voucher: voucher("unk-1"), idempotencyKey: "unk-1" })).rejects.toThrow("does not say whether it was posted");
    expect(await writeTallyVoucher({ voucher: voucher("unk-1"), idempotencyKey: "unk-1" })).toMatchObject({ ok: false, duplicate: true, confirmed: false });
    expect(imports()).toHaveLength(1);
    const registry = createFinanceToolRegistry();
    await expect(registry.call("connector.tally.write", { voucher: voucher("unk-2"), idempotencyKey: "unk-2" })).rejects.toThrow("does not say whether");
    expect(await registry.call("connector.tally.write", { voucher: voucher("unk-2"), idempotencyKey: "unk-2" })).toMatchObject({ ok: true, duplicate: true, readBackMatched: true });
  });

  test("a reply that does not say it was confirmed keeps the key, even when it carries counters", async () => {
    const { imports } = await fakeConnector({ raw: { created: 1, altered: 0 } });
    await expect(writeTallyVoucher({ voucher: voucher("nc-1"), idempotencyKey: "nc-1" })).rejects.toThrow("may be in Tally");
    expect(await writeTallyVoucher({ voucher: voucher("nc-1"), idempotencyKey: "nc-1" })).toMatchObject({ ok: false, duplicate: true, confirmed: false });
    expect(imports()).toHaveLength(1);
  });

  test("a confirmed reply that counted nothing posted nothing, so the key stays free", async () => {
    const { imports } = await fakeConnector({ raw: { confirmed: true, created: 0, altered: 0, voucher_id: null } });
    await expect(writeTallyVoucher({ voucher: voucher("zero-1"), idempotencyKey: "zero-1" })).rejects.toThrow("Tally rejected the voucher: Tally posted nothing");
    await expect(writeTallyVoucher({ voucher: voucher("zero-1"), idempotencyKey: "zero-1" })).rejects.toThrow("Tally posted nothing");
    expect(imports()).toHaveLength(2);
  });

  test("a timeout or a closed connection after the request was sent keeps the key, because Tally may have posted it", async () => {
    for (const [index, failure] of [new Error("Request timed out"), new Error("Connection closed")].entries()) {
      const key = `late-${index}`;
      let sent = 0;
      process.env.YORAITO_TALLY_COMPANY = "Demo Company";
      const root = mkdtempSync(join(tmpdir(), "yoraito-tally-"));
      roots.push(root);
      process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
      setTallyConnection(async () => ({
        callTool: async () => { sent += 1; throw failure; },
        close: async () => undefined,
      }) as never);
      await expect(writeTallyVoucher({ voucher: voucher(key), idempotencyKey: key })).rejects.toThrow("may be in Tally");
      expect(await writeTallyVoucher({ voucher: voucher(key), idempotencyKey: key })).toMatchObject({ ok: false, duplicate: true, confirmed: false });
      expect(sent).toBe(1);
    }
  });

  test("a connector that cannot be started sent nothing, so the key stays free", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-tally-"));
    roots.push(root);
    process.env.YORAITO_TALLY_COMPANY = "Demo Company";
    process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
    process.env.YORAITO_TALLY_MCP_COMMAND = "yoraito-tally-mcp-that-does-not-exist";
    await expect(writeTallyVoucher({ voucher: voucher("nostart-1"), idempotencyKey: "nostart-1" })).rejects.toThrow("is not a full path");
    expect(existsSync(join(root, "posted.json"))).toBe(false);
  });

  test("an approved custom connector is accepted; anything else is refused with the reason", () => {
    const custom = process.platform === "win32" ? "C:/tools/acme-tally.exe" : "/opt/acme/tally";
    const other = process.platform === "win32" ? "C:/tools/other.exe" : "/opt/acme/other";
    const list = JSON.stringify([custom]);
    expect(resolveTallyCommand(undefined, {})).toBe("yoraito-tally-mcp");
    expect(resolveTallyCommand("yoraito-tally-mcp", {})).toBe("yoraito-tally-mcp");
    expect(resolveTallyCommand(custom, { YORAITO_TALLY_ALLOWED_COMMANDS: list })).toBe(custom);
    expect(() => resolveTallyCommand(custom, {})).toThrow("is not on the approved list, so it was not started");
    expect(() => resolveTallyCommand(other, { YORAITO_TALLY_ALLOWED_COMMANDS: list })).toThrow("is not on the approved list");
    expect(() => resolveTallyCommand("python", { YORAITO_TALLY_ALLOWED_COMMANDS: list })).toThrow("is not a full path");
    expect(() => resolveTallyCommand(custom, { YORAITO_TALLY_ALLOWED_COMMANDS: "not json" })).toThrow("must be a JSON array of full paths");
    expect(() => resolveTallyCommand(custom, { YORAITO_TALLY_ALLOWED_COMMANDS: "{}" })).toThrow("must be a JSON array of full paths");
  });

  test("an install that ships the connector uses it without any approved list", () => {
    const shipped = process.platform === "win32" ? "C:/Apps/Work/resources/tally-connector/yoraito-tally-mcp.exe" : "/opt/work/resources/tally-connector/yoraito-tally-mcp";
    const env = { YORAITO_TALLY_BUNDLED_COMMAND: shipped };
    // Left empty, or saved as the default name: the shipped program, no environment variables needed.
    expect(resolveTallyCommand(undefined, env)).toBe(shipped);
    expect(resolveTallyCommand("yoraito-tally-mcp", env)).toBe(shipped);
    // Saved as its own full path: accepted. Any other program still needs the approved list.
    expect(resolveTallyCommand(shipped, env)).toBe(shipped);
    expect(() => resolveTallyCommand(process.platform === "win32" ? "C:/tools/other.exe" : "/opt/other", env)).toThrow("is not on the approved list");
  });

  test("with no folder for the record of posted vouchers nothing is sent", async () => {
    const { imports } = await fakeConnector({ confirmed: true });
    delete process.env.YORAITO_TALLY_IDEMPOTENCY_DIR;
    delete process.env.YORAITO_TALLY_OUTBOX_DIR;
    delete process.env.YORAITO_TALLY_XML_DIR;
    await expect(writeTallyVoucher({ voucher: voucher("nodir-1"), idempotencyKey: "nodir-1" })).rejects.toThrow("nothing was sent to Tally");
    expect(imports()).toHaveLength(0);
  });

  test("when the key cannot be saved the result and the error say so, instead of promising it will not be sent again", async () => {
    const { imports } = await fakeConnector({ confirmed: true });
    // A file where the folder should be: the key cannot be written.
    const blocker = join(process.env.YORAITO_TALLY_IDEMPOTENCY_DIR!, "afile");
    writeFileSync(blocker, "x");
    process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = join(blocker, "inside");
    expect(await writeTallyVoucher({ voucher: voucher("save-1"), idempotencyKey: "save-1" })).toMatchObject({ ok: true, confirmed: true, recorded: false });
    expect(imports()).toHaveLength(1);
  });

  test("the connector process does not inherit other YoraitoWork settings or credentials", () => {
    const config = tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "Demo Company" } as never);
    const env = tallyConnectorEnvironment({
      PATH: "/bin", HOME: "/home/x", YORAITO_TALLY_ALLOW_LAN: "1",
      YORAITO_TOKEN_HANDOFF_KEY: "k", YORAITO_QUICKBOOKS_REFRESH_TOKEN: "t", YORAITO_ONEDRIVE_SECRET: "s", UNRELATED: undefined,
    }, config);
    expect(env.PATH).toBe("/bin");
    expect(env.HOME).toBe("/home/x");
    expect(env.YORAITO_TALLY_COMPANY).toBe("Demo Company");
    expect(env.YORAITO_TALLY_ALLOW_LAN).toBe("1");
    expect(Object.keys(env).filter((key) => /^YORAITO_/i.test(key) && !/^YORAITO_TALLY_/i.test(key))).toEqual([]);
    expect("UNRELATED" in env).toBe(false);
  });

  test("the read-back looks for the reference that was sent, not the idempotency key", async () => {
    await fakeConnector({ confirmed: true });
    const registry = createFinanceToolRegistry();
    // The caller's own reference is what is in Tally, not the idempotency key.
    const own = { ...voucher("ref-1"), reference: "INV-77" };
    expect(await registry.call("connector.tally.write", { voucher: own, idempotencyKey: "ref-1" })).toMatchObject({ ok: true, readBackMatched: true });
  });

  test("an unconfirmed voucher is an error when the read-back is off, not a quiet ok:false", async () => {
    await fakeConnector({ confirmed: false });
    const registry = createFinanceToolRegistry();
    await expect(registry.call("connector.tally.write", { voucher: voucher("rb-1"), idempotencyKey: "rb-1", readBack: false })).rejects.toThrow("may be in Tally");
    await expect(registry.call("connector.tally.write", { voucher: voucher("rb-1"), idempotencyKey: "rb-1", readBack: false })).rejects.toThrow("not confirmed in Tally");
  });

  test("file mode is kept: reads exported XML and writes a voucher XML file, with no connector", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-tally-file-"));
    roots.push(root);
    writeFileSync(join(root, "companies.xml"), `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Demo Company"/></COLLECTION></DATA></BODY></ENVELOPE>`);
    const outbox = join(root, "outbox");
    process.env.YORAITO_TALLY_MODE = "file";
    process.env.YORAITO_TALLY_COMPANY = "Demo Company";
    process.env.YORAITO_TALLY_XML_DIR = root;
    process.env.YORAITO_TALLY_OUTBOX_DIR = outbox;
    process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
    setTallyConnection(async () => { throw new Error("file mode must not start the connector"); });
    const read = await readTallyCollection({ collection: "companies" });
    expect(read.records.length).toBeGreaterThan(0);
    expect(read.raw).toContain("Demo Company");
    const write = await writeTallyVoucher({
      voucher: { date: "2026-11-16", voucherType: "Purchase", narration: "File mode", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] },
      idempotencyKey: "file-1",
    });
    expect(write.mode).toBe("file");
    expect(write.path && readFileSync(write.path, "utf8")).toContain("<ISOPTIONAL>Yes</ISOPTIONAL>");
    const tool = await createFinanceToolRegistry().call("connector.tally.write", {
      voucher: { date: "2026-11-16", voucherType: "Purchase", narration: "File tool", lines: [{ ledger: "A", amount: 1 }, { ledger: "B", amount: -1 }] },
      idempotencyKey: "file-2",
    }) as { mode: string; path?: string };
    expect(tool.mode).toBe("file");
  });

  test("a line with stock items and batches is sent only to a connector that says it takes them", async () => {
    const stock = {
      date: "2026-11-30", voucherType: "Journal", narration: "Freight on stock", reference: "S-1",
      lines: [
        { ledger: "Freight on stock", amount: -70, isDeemedPositive: true, items: [{ item: "Widget B", amount: 70, batches: [{ batch: "L9", amount: 70, godown: "Main store" }] }] },
        { ledger: "Prepaid freight", amount: 70, isDeemedPositive: false },
      ],
    };
    // An older connector has no tally_capabilities: it would drop the items, so nothing is sent and the key stays free.
    const old = await fakeConnector();
    await expect(writeTallyVoucher({ voucher: stock, idempotencyKey: "s-1" })).rejects.toThrow("cannot post stock items");
    expect(old.imports()).toHaveLength(0);
    const current = await fakeConnector({ confirmed: true }, { import_voucher: { items: true }, vouchers: { items: true } });
    const posted = await writeTallyVoucher({ voucher: stock, idempotencyKey: "s-1" });
    expect(posted.confirmed).toBe(true);
    expect(current.imports()[0]!.args.voucher.lines).toEqual([
      { ledger: "Freight on stock", amount: 70, is_deemed_positive: true, items: [{ item: "Widget B", amount: 70, batches: [{ batch: "L9", amount: 70, godown: "Main store" }] }] },
      { ledger: "Prepaid freight", amount: 70, is_deemed_positive: false },
    ]);
    // A voucher without stock items does not ask.
    await writeTallyVoucher({ voucher: voucher("plain-1"), idempotencyKey: "plain-1" });
    expect(current.calls.filter((call) => call.name === "tally_capabilities")).toHaveLength(1);
  });

  test("stock items that do not add up are refused before anything is sent", async () => {
    const { calls } = await fakeConnector({ confirmed: true }, { import_voucher: { items: true } });
    const off = (items: unknown) => ({ date: "2026-11-30", voucherType: "Journal", narration: "x", lines: [
      { ledger: "Freight on stock", amount: -70, isDeemedPositive: true, items }, { ledger: "Prepaid freight", amount: 70, isDeemedPositive: false }] }) as any;
    await expect(writeTallyVoucher({ voucher: off([{ item: "Widget B", amount: 60 }]), idempotencyKey: "bad-1" })).rejects.toThrow("the stock items add up to 60.00, the line to 70.00");
    await expect(writeTallyVoucher({ voucher: off([{ item: "Widget B", amount: 70, batches: [{ batch: "L9", amount: 50 }] }]), idempotencyKey: "bad-2" })).rejects.toThrow("the batches add up to 50.00");
    await expect(writeTallyVoucher({ voucher: off([{ item: "Widget B", amount: 70, batches: [{ batch: " ", amount: 70 }] }]), idempotencyKey: "bad-3" })).rejects.toThrow("a batch has no name");
    expect(calls).toHaveLength(0);
  });

  test("file mode writes a line's stock items and batches as Tally import XML", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-tally-file-"));
    roots.push(root);
    process.env.YORAITO_TALLY_MODE = "file";
    process.env.YORAITO_TALLY_COMPANY = "Demo Company";
    process.env.YORAITO_TALLY_OUTBOX_DIR = join(root, "outbox");
    process.env.YORAITO_TALLY_IDEMPOTENCY_DIR = root;
    setTallyConnection(async () => { throw new Error("file mode must not start the connector"); });
    const write = await createFinanceToolRegistry().call("connector.tally.write", {
      voucher: { date: "2026-11-30", voucherType: "Journal", narration: "Freight on stock", lines: [
        { ledger: "Freight on stock", amount: -70, isDeemedPositive: true, items: [{ item: "Widget B", amount: 70, batches: [{ batch: "L9", amount: 70, godown: "Main store" }] }] },
        { ledger: "Prepaid freight", amount: 70 }] },
      idempotencyKey: "file-stock-1",
    }) as { path?: string };
    expect(readFileSync(write.path!, "utf8")).toContain("<LEDGERNAME>Freight on stock</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-70.00</AMOUNT>"
      + "<INVENTORYALLOCATIONS.LIST><STOCKITEMNAME>Widget B</STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-70.00</AMOUNT>"
      + "<BATCHALLOCATIONS.LIST><GODOWNNAME>Main store</GODOWNNAME><BATCHNAME>L9</BATCHNAME><AMOUNT>-70.00</AMOUNT></BATCHALLOCATIONS.LIST></INVENTORYALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>");
  });

  test("still parses Tally's import counters, including the IMPORTRESULT form", () => {
    expect(parseTallyImportReply("<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><LASTVCHID>4127</LASTVCHID><IGNORED>0</IGNORED><ERRORS>0</ERRORS><CANCELLED>0</CANCELLED><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>"))
      .toEqual({ created: 1, altered: 0, ignored: 0, errors: 0, exceptions: 0, cancelled: 0, voucherId: "4127", lineErrors: [] });
    expect(parseTallyImportReply("<IMPORTRESULT><CREATED>0</CREATED><ALTERED>2</ALTERED><ERRORS>0</ERRORS></IMPORTRESULT>")).toMatchObject({ created: 0, altered: 2 });
    expect(parseTallyImportReply("<RESPONSE>1</RESPONSE>")).toBeNull();
  });

  test("configuration: company required, TallyPrime on this computer unless allowed, the server command and its arguments", () => {
    expect(() => tallyConfigFromEnv({})).toThrow("Tally company is not configured");
    expect(() => tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "C", YORAITO_TALLY_URL: "http://10.0.0.5:9000" })).toThrow("off this computer");
    expect(tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "C" })).toMatchObject({ mode: "http", url: "http://127.0.0.1:9000", command: "yoraito-tally-mcp", args: [] });
    expect(tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "C", YORAITO_TALLY_MODE: "file", YORAITO_TALLY_URL: "http://10.0.0.5:9000" })).toMatchObject({ mode: "file" });
    expect(tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "C", YORAITO_TALLY_MCP_COMMAND: "python", YORAITO_TALLY_MCP_ARGS: "[\"-m\", \"yoraito_core.connectors.tally.mcp_pack\"]", YORAITO_TALLY_URL: "http://localhost:9001" }))
      .toMatchObject({ command: "python", args: ["-m", "yoraito_core.connectors.tally.mcp_pack"], url: "http://localhost:9001" });
    expect(() => tallyConfigFromEnv({ YORAITO_TALLY_COMPANY: "C", YORAITO_TALLY_MCP_ARGS: "-m x" })).toThrow("JSON array");
  });
});
