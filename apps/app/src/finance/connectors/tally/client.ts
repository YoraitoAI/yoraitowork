/**
 * TallyPrime from YoraitoWork, in two modes:
 *
 * - **http** (default): through yoraito-core's Tally connector. YoraitoWork starts its `yoraito-tally-mcp` server (or
 *   the command in YORAITO_TALLY_MCP_COMMAND) and calls the tally_* tools, so TallyPrime's quirks (UTF-16, collections
 *   that work and report names that do not, formulas in CHILDOF, import reply counters) are handled once, in core.
 * - **file**: offline fallback, unchanged. Reads collections exported as XML from a folder and writes approved
 *   vouchers as Tally import XML to an outbox, for a person to import in TallyPrime.
 *
 * YoraitoWork keeps what is its own in both modes: the idempotency key that stops an approved voucher being posted
 * twice, and the shape flows see.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

export type TallyMode = "http" | "file";

export type TallyConfig = {
  mode: TallyMode;
  url: string;
  company: string;
  xmlDir?: string;
  outboxDir?: string;
  timeoutMs: number;
  /** http mode: the command that starts the tally_* MCP server, and its arguments. */
  command?: string;
  args?: string[];
};

export type TallyRecord = Record<string, unknown>;

export type TallyReadResult = {
  collection: string;
  company: string;
  records: TallyRecord[];
  raw?: string;
};

/** A batch of a stock item on a voucher line. The amount is positive, on the side of its line. */
export type TallyStockBatch = {
  batch: string;
  amount: number;
  godown?: string;
  quantity?: number;
};

/**
 * Part of a voucher line that goes to a stock item: cost added to stock (a journal line to a ledger that affects
 * inventory values) or goods bought. The amount is positive, on the side of its line. Without a quantity it changes
 * the item's value only.
 */
export type TallyStockItem = {
  item: string;
  amount: number;
  quantity?: number;
  unit?: string;
  rate?: number;
  batches?: TallyStockBatch[];
};

export type TallyVoucherLine = {
  ledger: string;
  /** Tally's import convention, unchanged: a negative amount is a debit, a positive one a credit. */
  amount: number;
  isDeemedPositive?: boolean;
  narration?: string;
  /** The stock items (and batches) this line goes to; they add up to the line, and batches to their item. */
  items?: TallyStockItem[];
};

export type TallyVoucher = {
  date: string;
  voucherType: string;
  narration: string;
  reference?: string;
  partyLedger?: string;
  lines: TallyVoucherLine[];
  optional?: boolean;
};

export type TallyWriteResult = {
  ok: boolean;
  duplicate: boolean;
  idempotencyKey: string;
  mode: TallyMode;
  path?: string;
  response?: string;
  readBack?: TallyReadResult;
  /** HTTP mode: what Tally's import reply counted, and the id it gave the voucher (LASTVCHID). */
  created?: number;
  altered?: number;
  voucherId?: string;
  /** False when Tally answered without saying whether the voucher was posted; the key is kept so it is not sent twice. */
  confirmed?: boolean;
  /** False when the key could not be saved, so a retry under it could post the voucher again. Absent when it was saved. */
  recorded?: boolean;
};

/** The connector could not be started, so nothing was sent to Tally. */
export class TallyConnectError extends Error {}
/** The connector answered the request with an error of its own (a refusal, or input it would not send). */
export class TallyToolError extends Error {}

/** Tally's answer to an Import Data request: the counters in its RESPONSE (or IMPORTRESULT) block and any LINEERROR text. */
export type TallyImportReply = {
  created: number;
  altered: number;
  ignored: number;
  errors: number;
  exceptions: number;
  cancelled: number;
  voucherId?: string;
  lineErrors: string[];
};

/**
 * Read Tally's import reply. A successful import answers with counters, for example
 * `<CREATED>1</CREATED><ALTERED>0</ALTERED>...<ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS>`; a refused one adds `<LINEERROR>`.
 * Returns null when the reply carries neither, so the caller cannot tell whether anything was posted.
 */
export function parseTallyImportReply(text: string): TallyImportReply | null {
  const count = (tag: string): number | undefined => {
    const match = new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`, "i").exec(text);
    return match ? Number(match[1]) : undefined;
  };
  const lineErrors = [...text.matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/gi)].map((match) => (match[1] ?? "").trim()).filter(Boolean);
  const created = count("CREATED");
  const altered = count("ALTERED");
  const errors = count("ERRORS");
  if (created === undefined && altered === undefined && errors === undefined && lineErrors.length === 0) return null;
  const voucherId = /<LASTVCHID>\s*([^<\s]+)\s*<\/LASTVCHID>/i.exec(text)?.[1];
  return {
    created: created ?? 0,
    altered: altered ?? 0,
    ignored: count("IGNORED") ?? 0,
    errors: errors ?? 0,
    exceptions: count("EXCEPTIONS") ?? 0,
    cancelled: count("CANCELLED") ?? 0,
    ...(voucherId && voucherId !== "0" ? { voucherId } : {}),
    lineErrors,
  };
}

/** Why Tally did not post the voucher, or null when it created or altered one with no error. */
export function tallyImportRefusal(reply: TallyImportReply): string | null {
  if (reply.lineErrors.length) return reply.lineErrors.join("; ");
  if (reply.errors > 0) return `Tally counted ${reply.errors} error${reply.errors === 1 ? "" : "s"}.`;
  if (reply.exceptions > 0) return `Tally counted ${reply.exceptions} exception${reply.exceptions === 1 ? "" : "s"}.`;
  if (reply.created + reply.altered === 0) {
    return `Tally posted nothing (created 0, altered 0${reply.ignored ? `, ignored ${reply.ignored}` : ""}${reply.cancelled ? `, cancelled ${reply.cancelled}` : ""}).`;
  }
  return null;
}

const COLLECTION_ALIASES: Record<string, string> = {
  companies: "List of Companies",
  groups: "List of Groups",
  ledgers: "List of Ledgers",
  "stock-items": "List of Stock Items",
  "stock-groups": "List of Stock Groups",
  batches: "List of Batches",
  godowns: "List of Godowns",
  "price-levels": "List of Price Levels",
  "sales-orders": "List of Sales Orders",
  "purchase-orders": "List of Purchase Orders",
  vouchers: "List of Vouchers",
  "day-book": "Day Book",
};

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function parseCompany(environment: Record<string, string | undefined> = process.env) {
  return environment.YORAITO_TALLY_COMPANY?.trim() ?? "";
}

export function tallyConfigFromEnv(environment: Record<string, string | undefined> = process.env): TallyConfig {
  const mode = environment.YORAITO_TALLY_MODE?.trim() === "file" ? "file" : "http";
  const url = environment.YORAITO_TALLY_URL?.trim() || "http://127.0.0.1:9000";
  const company = parseCompany(environment);
  if (!company) throw new Error("Tally company is not configured. Add it in Connections.");
  if (mode === "http") {
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new Error("Tally URL must be a valid URL."); }
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname) && environment.YORAITO_TALLY_ALLOW_LAN !== "true") {
      throw new Error("Tally is configured off this computer. Set YORAITO_TALLY_ALLOW_LAN=true only if the Tally gateway is on your trusted network.");
    }
  }
  let args: string[] = [];
  const rawArgs = environment.YORAITO_TALLY_MCP_ARGS?.trim();
  if (rawArgs) {
    try { args = JSON.parse(rawArgs); } catch { throw new Error("YORAITO_TALLY_MCP_ARGS must be a JSON array of strings."); }
    if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) throw new Error("YORAITO_TALLY_MCP_ARGS must be a JSON array of strings.");
  }
  return {
    mode,
    url,
    company,
    ...(environment.YORAITO_TALLY_XML_DIR?.trim() ? { xmlDir: environment.YORAITO_TALLY_XML_DIR.trim() } : {}),
    ...(environment.YORAITO_TALLY_OUTBOX_DIR?.trim() ? { outboxDir: environment.YORAITO_TALLY_OUTBOX_DIR.trim() } : {}),
    // Starting the connector and a month of vouchers take longer than one direct request did.
    timeoutMs: Number(environment.YORAITO_TALLY_TIMEOUT_MS ?? 120_000),
    command: environment.YORAITO_TALLY_MCP_COMMAND?.trim() || "yoraito-tally-mcp",
    args,
  };
}

/**
 * @deprecated The report a collection used to be requested by over HTTP. TallyPrime 7.2 answers every one of these
 * with "Unknown Request, cannot be processed", so http mode now reads through yoraito-core. Kept for callers; file mode
 * still names its files by collection.
 */
export function tallyCollectionReport(collection: string): string {
  const report = COLLECTION_ALIASES[collection];
  if (!report) throw new Error(`Unknown Tally collection: ${collection}. Use one of ${Object.keys(COLLECTION_ALIASES).join(", ")}.`);
  return report;
}

/** @deprecated See tallyCollectionReport: http reads go through yoraito-core's tally_* tools. */
export function buildTallyExportRequest(input: { collection: string; company: string; from?: string; to?: string }): string {
  const from = input.from ? `<SVFROMDATE TYPE="Date">${escapeXml(input.from)}</SVFROMDATE>` : "";
  const to = input.to ? `<SVTODATE TYPE="Date">${escapeXml(input.to)}</SVTODATE>` : "";
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>${escapeXml(tallyCollectionReport(input.collection))}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(input.company)}</SVCURRENTCOMPANY>${from}${to}</STATICVARIABLES></REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>`;
}

const cents = (value: number) => Math.round(value * 100);

/**
 * Why a voucher's stock items cannot be sent, or null: the items of a line add up to the line, an item's batches to
 * the item, and every item and batch is named. Checked before anything is sent, in both modes.
 */
export function tallyStockItemsProblem(voucher: TallyVoucher): string | null {
  for (const line of voucher.lines) {
    if (!line.items?.length) continue;
    const items = line.items.reduce((sum, item) => sum + cents(item.amount), 0);
    if (items !== cents(Math.abs(line.amount))) return `${line.ledger}: the stock items add up to ${(items / 100).toFixed(2)}, the line to ${Math.abs(line.amount).toFixed(2)}.`;
    for (const item of line.items) {
      if (!item.item.trim()) return `${line.ledger}: a stock item has no name.`;
      if (item.amount < 0 || (item.batches ?? []).some((batch) => batch.amount < 0)) return `${line.ledger}: stock item and batch amounts are positive, on the side of their line.`;
      if (!item.batches?.length) continue;
      if (item.batches.some((batch) => !batch.batch.trim())) return `${line.ledger}, ${item.item}: a batch has no name.`;
      const batches = item.batches.reduce((sum, batch) => sum + cents(batch.amount), 0);
      if (batches !== cents(item.amount)) return `${line.ledger}, ${item.item}: the batches add up to ${(batches / 100).toFixed(2)}, the item to ${item.amount.toFixed(2)}.`;
    }
  }
  return null;
}

function stockItemsXml(line: TallyVoucherLine): string {
  // The line's sign and side, as TallyPrime nests a journal line's inventory allocations under the ledger entry.
  const sign = line.amount < 0 ? -1 : 1;
  const side = line.isDeemedPositive ? "Yes" : "No";
  const quantity = (value: number | undefined, unit: string | undefined) => {
    if (value === undefined) return "";
    const text = escapeXml(` ${value} ${unit ?? ""}`.trimEnd());
    return `<ACTUALQTY>${text}</ACTUALQTY><BILLEDQTY>${text}</BILLEDQTY>`;
  };
  return (line.items ?? []).map((item) => `<INVENTORYALLOCATIONS.LIST><STOCKITEMNAME>${escapeXml(item.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${side}</ISDEEMEDPOSITIVE>${item.rate !== undefined ? `<RATE>${item.rate}${item.unit ? `/${escapeXml(item.unit)}` : ""}</RATE>` : ""}<AMOUNT>${(sign * item.amount).toFixed(2)}</AMOUNT>${quantity(item.quantity, item.unit)}${(item.batches ?? []).map((batch) => `<BATCHALLOCATIONS.LIST>${batch.godown ? `<GODOWNNAME>${escapeXml(batch.godown)}</GODOWNNAME>` : ""}<BATCHNAME>${escapeXml(batch.batch)}</BATCHNAME><AMOUNT>${(sign * batch.amount).toFixed(2)}</AMOUNT>${quantity(batch.quantity, item.unit)}</BATCHALLOCATIONS.LIST>`).join("")}</INVENTORYALLOCATIONS.LIST>`).join("");
}

/** The Tally import XML of one voucher: what file mode writes to the outbox. */
export function buildTallyVoucherImport(input: { company: string; voucher: TallyVoucher; idempotencyKey: string }): string {
  const lines = input.voucher.lines.map((line) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(line.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${line.isDeemedPositive ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${line.amount.toFixed(2)}</AMOUNT>${line.narration ? `<NARRATION>${escapeXml(line.narration)}</NARRATION>` : ""}${stockItemsXml(line)}</ALLLEDGERENTRIES.LIST>`).join("");
  const optional = input.voucher.optional === false ? "" : `<ISOPTIONAL>Yes</ISOPTIONAL>`;
  const reference = input.voucher.reference ?? input.idempotencyKey;
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(input.company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${escapeXml(input.voucher.voucherType)}" ACTION="Create" OBJVIEW="Invoice Voucher View">${optional}<DATE>${escapeXml(input.voucher.date)}</DATE><NARRATION>${escapeXml(input.voucher.narration)}</NARRATION><REFERENCE>${escapeXml(reference)}</REFERENCE>${input.voucher.partyLedger ? `<PARTYLEDGERNAME>${escapeXml(input.voucher.partyLedger)}</PARTYLEDGERNAME>` : ""}${lines}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

function flattenTallyObjects(value: unknown, collection: string): TallyRecord[] {
  if (!value || typeof value !== "object") return [];
  const out: TallyRecord[] = [];
  const walk = (entry: unknown) => {
    if (Array.isArray(entry)) { entry.forEach(walk); return; }
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    const name = record["@_NAME"] ?? record.NAME ?? record["@_ID"];
    if (typeof name === "string") out.push(record);
    for (const [key, child] of Object.entries(record)) {
      if (key.startsWith("@_") || key === "NAME" || key === "LANGUAGE" || key === "VERSION") continue;
      walk(child);
    }
  };
  walk(value);
  return out.map((record) => ({ collection, ...record }));
}

export async function parseTallyResponse(xml: string, collection: string): Promise<TallyReadResult> {
  const { XMLParser } = await import("fast-xml-parser");
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text" });
  return { collection, company: "", records: flattenTallyObjects(parser.parse(xml), collection), raw: xml };
}

export async function readTallyCollection(input: { collection: string; from?: string; to?: string; items?: string[]; config?: TallyConfig }): Promise<TallyReadResult> {
  const config = input.config ?? tallyConfigFromEnv();
  if (config.mode === "file") {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    if (!config.xmlDir) throw new Error("Tally file mode needs a folder containing exported XML.");
    const name = `${input.collection}.xml`;
    const xml = await readFile(join(config.xmlDir, name), "utf8");
    return { ...(await parseTallyResponse(xml, input.collection)), company: config.company };
  }
  return readThroughCore(input, config);
}

export async function writeTallyVoucher(input: { voucher: TallyVoucher; idempotencyKey?: string; config?: TallyConfig }): Promise<TallyWriteResult> {
  const config = input.config ?? tallyConfigFromEnv();
  const { createHash } = await import("node:crypto");
  const key = input.idempotencyKey?.trim() || createHash("sha256").update(JSON.stringify(input.voucher)).digest("hex");
  const { mkdir, readFile, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  // The record of what was already posted has to outlive a restart and a temp-folder clean-up, or a retry posts the
  // voucher again. With no folder configured the write is refused rather than kept somewhere that can be cleared.
  const idempotencyDir = config.outboxDir ?? process.env.YORAITO_TALLY_IDEMPOTENCY_DIR ?? config.xmlDir;
  if (!idempotencyDir) throw new Error("No folder is set for the record of posted vouchers, so nothing was sent to Tally. Set YORAITO_TALLY_IDEMPOTENCY_DIR (the desktop app sets it for each client).");
  const idempotencyFile = join(idempotencyDir, "posted.json");
  let posted: Record<string, TallyWriteResult> = {};
  try { posted = JSON.parse(await readFile(idempotencyFile, "utf8")); } catch { /* first write */ }
  if (posted[key]) return { ...posted[key]!, duplicate: true };
  const stockProblem = tallyStockItemsProblem(input.voucher);
  if (stockProblem) throw new Error(`Tally rejected the voucher: ${stockProblem} Nothing was sent.`);
  const xml = buildTallyVoucherImport({ company: config.company, voucher: input.voucher, idempotencyKey: key });
  if (config.mode === "file") {
    if (!config.outboxDir) throw new Error("Tally file mode needs an outbox folder for voucher XML.");
    await mkdir(config.outboxDir, { recursive: true });
    const path = join(config.outboxDir, `${key}.xml`);
    await writeFile(path, xml);
    const result: TallyWriteResult = { ok: true, duplicate: false, idempotencyKey: key, mode: "file", path };
    posted[key] = result;
    await mkdir(idempotencyDir, { recursive: true });
    await writeFile(idempotencyFile, JSON.stringify(posted, null, 2), { mode: 0o600 });
    return result;
  }
  // Save the key. Re-read the file first so a write made since the start of this call is not lost, and write through a
  // temporary file so a crash cannot leave half a file. Returns false when it could not be saved.
  const remember = async (result: TallyWriteResult): Promise<boolean> => {
    try {
      const { rename } = await import("node:fs/promises");
      let latest: Record<string, TallyWriteResult> = {};
      try { latest = JSON.parse(await readFile(idempotencyFile, "utf8")); } catch { /* none yet */ }
      latest[key] = result;
      posted = latest;
      await mkdir(idempotencyDir, { recursive: true });
      const temporary = `${idempotencyFile}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(latest, null, 2), { mode: 0o600 });
      await rename(temporary, idempotencyFile);
      return true;
    } catch {
      posted[key] = result;
      return false;
    }
  };
  const voucher = input.voucher;
  // An older connector would drop the stock items and post the ledger lines alone, so ask first and send nothing
  // when it cannot take them.
  if (voucher.lines.some((line) => line.items?.length)) {
    let supported = false;
    try {
      const capabilities = await callTallyTool("tally_capabilities", {}, config);
      supported = (capabilities.import_voucher as { items?: unknown } | undefined)?.items === true;
    } catch (error) {
      if (error instanceof TallyConnectError) throw new Error(`Tally rejected the voucher: ${error.message}`);
      supported = false;
    }
    if (!supported) throw new Error("Tally rejected the voucher: the Tally connector cannot post stock items on voucher lines (it has no tally_capabilities, or says it cannot). Update yoraito-core, or use file mode. Nothing was sent.");
  }
  let reply: Record<string, unknown>;
  try {
    reply = await callTallyTool("tally_import_voucher", {
      company: config.company,
      voucher: {
        date: voucher.date,
        voucher_type: voucher.voucherType,
        narration: voucher.narration,
        reference: voucher.reference ?? key,
        ...(voucher.partyLedger ? { party_ledger: voucher.partyLedger } : {}),
        optional: voucher.optional !== false,
        // Tally's convention, as before: a negative amount is a debit.
        lines: voucher.lines.map((line) => ({
          ledger: line.ledger,
          amount: Math.abs(line.amount),
          is_deemed_positive: line.isDeemedPositive ?? line.amount < 0,
          ...(line.narration ? { narration: line.narration } : {}),
          ...(line.items?.length ? {
            items: line.items.map((item) => ({
              item: item.item,
              amount: item.amount,
              ...(item.quantity !== undefined ? { quantity: item.quantity } : {}),
              ...(item.unit ? { unit: item.unit } : {}),
              ...(item.rate !== undefined ? { rate: item.rate } : {}),
              ...(item.batches?.length ? { batches: item.batches.map((batch) => ({ batch: batch.batch, amount: batch.amount, ...(batch.godown ? { godown: batch.godown } : {}), ...(batch.quantity !== undefined ? { quantity: batch.quantity } : {}) })) } : {}),
            })),
          } : {}),
        })),
      },
    }, config);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // Nothing reached Tally (the connector would not start), or the connector answered with an error of its own: a refusal,
    // or a voucher that does not balance. Either way nothing was posted, so the key stays free for a corrected retry.
    if (error instanceof TallyConnectError || error instanceof TallyToolError) {
      throw new Error(`Tally rejected the voucher: ${reason.replace(/^TallyPrime refused the voucher: /, "")}`);
    }
    // Anything else (a timeout, a closed connection, a reply that could not be read) happened after the request was sent,
    // so the voucher may be in Tally. Keep the key so a retry does not post it twice.
    const saved = await remember({ ok: false, duplicate: false, idempotencyKey: key, mode: "http", confirmed: false });
    throw new Error(unconfirmedMessage(key, saved, `No answer from Tally (${reason}).`));
  }
  const created = Number(reply.created ?? 0);
  const altered = Number(reply.altered ?? 0);
  if (reply.confirmed !== true) {
    // Tally answered without counters, or the connector did not say it was confirmed: the voucher may or may not be in Tally.
    const saved = await remember({ ok: false, duplicate: false, idempotencyKey: key, mode: "http", confirmed: false });
    throw new Error(unconfirmedMessage(key, saved, "Tally's reply does not say whether it was posted."));
  }
  if (!(created + altered > 0)) {
    // A confirmed reply that counted nothing created or altered: Tally posted nothing, so the key stays free.
    throw new Error(`Tally rejected the voucher: Tally posted nothing (created ${created}, altered ${altered}).`);
  }
  const result: TallyWriteResult = {
    ok: true, duplicate: false, idempotencyKey: key, mode: "http", confirmed: true,
    created, altered,
    ...(typeof reply.voucher_id === "string" && reply.voucher_id ? { voucherId: reply.voucher_id } : {}),
  };
  if (!(await remember(result))) result.recorded = false;
  return result;
}

function unconfirmedMessage(key: string, saved: boolean, why: string): string {
  return saved
    ? `${why} Voucher ${key} may be in Tally, so it will not be sent again under this key. Check Tally's Day Book, or read the vouchers back, before posting it under a new key.`
    : `${why} Voucher ${key} may be in Tally, and the key could not be saved, so a retry under it could post the voucher a second time. Check Tally's Day Book before retrying.`;
}

// ---------------------------------------------------------------------------------------------------------------
// http mode: yoraito-core's tally_* tools

export const TALLY_COLLECTIONS = ["companies", "groups", "ledgers", "stock-items", "stock-groups", "batches", "godowns", "price-levels", "sales-orders", "purchase-orders", "vouchers", "day-book"] as const;
export type TallyCollection = (typeof TALLY_COLLECTIONS)[number];

/** Masters read through tally_collection, with the fields asked for. */
const MASTERS: Partial<Record<TallyCollection, { type: string; fields: string[] }>> = {
  groups: { type: "Group", fields: ["Parent", "PrimaryGroup", "IsRevenue", "IsDeemedPositive"] },
  ledgers: { type: "Ledger", fields: ["Parent", "OpeningBalance", "ClosingBalance", "GSTRegistrationType", "PartyGSTIN"] },
  "stock-groups": { type: "StockGroup", fields: ["Parent"] },
};

type Connect = (config: TallyConfig) => Promise<Client>;
let connectOverride: Connect | undefined;

/** Tests and embedders: use this connection instead of starting the server command. Pass undefined to reset. */
export function setTallyConnection(connect: Connect | undefined): void {
  connectOverride = connect;
}

/**
 * The environment the Tally connector process starts with: this process's, minus every YoraitoWork setting that is not
 * Tally's. Other connectors' credentials and the token hand-off key live in YORAITO_* variables, and the Tally connector
 * has no use for them. Pass the real process environment as `source`.
 */
export function tallyConnectorEnvironment(source: Record<string, string | undefined>, config: TallyConfig): Record<string, string> {
  const parsed = new URL(config.url);
  const kept = Object.entries(source).filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && (!/^YORAITO_/i.test(entry[0]) || /^YORAITO_TALLY_/i.test(entry[0])));
  return {
    ...Object.fromEntries(kept),
    YORAITO_TALLY_COMPANY: config.company,
    YORAITO_TALLY_HOST: parsed.hostname.replace(/^\[|\]$/g, ""),
    YORAITO_TALLY_PORT: parsed.port || "9000",
  };
}

const BUNDLED_CONNECTOR = "yoraito-tally-mcp";

/**
 * The program the Tally connector starts. The bundled connector is always allowed. Any other program, a custom
 * connector, has to be named by its full path and be on the approved list, YORAITO_TALLY_ALLOWED_COMMANDS (a JSON
 * array of full paths). A name that is not on the list is refused with the reason and never started. The list has
 * to be written by whoever administers the install, not by the same place that holds the connection settings;
 * otherwise a changed connection setting could approve itself.
 */
export function resolveTallyCommand(command: string | undefined, environment: Record<string, string | undefined> = process.env): string {
  const wanted = command?.trim() || BUNDLED_CONNECTOR;
  // The installer ships the connector and the app records where (YORAITO_TALLY_BUNDLED_COMMAND); a development run has none and uses the PATH.
  const bundled = environment.YORAITO_TALLY_BUNDLED_COMMAND?.trim();
  if (wanted === BUNDLED_CONNECTOR) return bundled || wanted;
  const same = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  const normal = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  if (bundled && same(normal(bundled), normal(wanted))) return wanted;
  if (!/^(?:[a-zA-Z]:[\\/]|\/)/.test(wanted)) {
    throw new TallyConnectError(`The Tally connector command "${wanted}" is not a full path. A custom connector must be given by its full path and listed in YORAITO_TALLY_ALLOWED_COMMANDS; leave the command empty to use the bundled ${BUNDLED_CONNECTOR}.`);
  }
  let allowed: unknown = [];
  const raw = environment.YORAITO_TALLY_ALLOWED_COMMANDS?.trim();
  if (raw) {
    try { allowed = JSON.parse(raw); } catch { throw new TallyConnectError("YORAITO_TALLY_ALLOWED_COMMANDS must be a JSON array of full paths."); }
  }
  if (!Array.isArray(allowed) || !allowed.every((entry) => typeof entry === "string")) throw new TallyConnectError("YORAITO_TALLY_ALLOWED_COMMANDS must be a JSON array of full paths.");
  if (!(allowed as string[]).some((entry) => same(normal(entry), normal(wanted)))) {
    throw new TallyConnectError(`The Tally connector command "${wanted}" is not on the approved list, so it was not started. Add its full path to YORAITO_TALLY_ALLOWED_COMMANDS, or leave the command empty to use the bundled ${BUNDLED_CONNECTOR}.`);
  }
  return wanted;
}

async function startServer(config: TallyConfig): Promise<Client> {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const command = resolveTallyCommand(config.command);
  const transport = new StdioClientTransport({
    command,
    args: config.args ?? [],
    env: tallyConnectorEnvironment(process.env, config),
    stderr: "ignore",
  });
  const client = new Client({ name: "yoraitowork", version: "1" });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new TallyConnectError(`Could not start the Tally connector (${command}). This install has no bundled connector: install yoraito-core with its mcp extra so that yoraito-tally-mcp is on the PATH, set YORAITO_TALLY_MCP_COMMAND, or use file mode. ${error instanceof Error ? error.message : String(error)}`);
  }
  return client;
}

/** Call one tally_* tool and return its JSON result; a tool error becomes an Error with the connector's message. */
export async function callTallyTool(name: string, args: Record<string, unknown>, config: TallyConfig = tallyConfigFromEnv()): Promise<Record<string, unknown>> {
  const client = await (connectOverride ?? startServer)(config);
  try {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: config.timeoutMs });
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text) : "")).join("");
    if (result.isError) throw new TallyToolError(text.replace(/^Error executing tool \S+: /, "") || `${name} failed.`);
    const structured = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
    if (structured && typeof structured === "object") return (structured.result as Record<string, unknown> | undefined) ?? structured;
    return JSON.parse(text) as Record<string, unknown>;
  } finally {
    if (!connectOverride) await client.close().catch(() => undefined);
  }
}

async function readThroughCore(input: { collection: string; from?: string; to?: string; items?: string[] }, config: TallyConfig): Promise<TallyReadResult> {
  const collection = input.collection as TallyCollection;
  const done = (records: unknown) => ({ collection, company: config.company, records: (Array.isArray(records) ? records : []) as TallyRecord[] });
  const period = () => {
    if (!input.from || !input.to) throw new Error(`Reading ${collection} needs a period: give from and to (YYYY-MM-DD).`);
    return { start: input.from, end: input.to };
  };
  switch (collection) {
    case "companies": return done((await callTallyTool("tally_companies", {}, config)).companies);
    case "godowns": return done((await callTallyTool("tally_godowns", { company: config.company }, config)).godowns);
    case "stock-items": return done((await callTallyTool("tally_stock_items", { company: config.company }, config)).stock_items);
    case "batches": {
      if (!input.items?.length) throw new Error("Reading batches needs the stock items: give items (names as stock-items shows them).");
      return done((await callTallyTool("tally_batches", { items: input.items, company: config.company }, config)).batches);
    }
    case "vouchers":
    case "day-book":
      return done((await callTallyTool("tally_vouchers", { ...period(), company: config.company }, config)).vouchers);
    case "sales-orders":
    case "purchase-orders": {
      const kind = collection === "sales-orders" ? /sales order/i : /purchase order/i;
      const vouchers = (await callTallyTool("tally_vouchers", { ...period(), company: config.company }, config)).vouchers;
      return done((Array.isArray(vouchers) ? vouchers : []).filter((voucher) => kind.test(String((voucher as TallyRecord).voucher_type ?? ""))));
    }
    case "price-levels":
      throw new Error("Price levels are not read in http mode yet: yoraito-core's Tally connector does not export them. File mode reads price-levels.xml.");
    default: {
      const master = MASTERS[collection];
      if (!master) throw new Error(`Unknown Tally collection: ${input.collection}. Use one of ${TALLY_COLLECTIONS.join(", ")}.`);
      return done((await callTallyTool("tally_collection", { object_type: master.type, fields: master.fields, company: config.company }, config)).records);
    }
  }
}
