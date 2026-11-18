export type TallyMode = "http" | "file";

export type TallyConfig = {
  mode: TallyMode;
  url: string;
  company: string;
  xmlDir?: string;
  outboxDir?: string;
  timeoutMs: number;
};

export type TallyRecord = Record<string, unknown>;

export type TallyReadResult = {
  collection: string;
  company: string;
  records: TallyRecord[];
  raw?: string;
};

export type TallyVoucherLine = {
  ledger: string;
  amount: number;
  isDeemedPositive?: boolean;
  narration?: string;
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
};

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
  return {
    mode,
    url,
    company,
    ...(environment.YORAITO_TALLY_XML_DIR?.trim() ? { xmlDir: environment.YORAITO_TALLY_XML_DIR.trim() } : {}),
    ...(environment.YORAITO_TALLY_OUTBOX_DIR?.trim() ? { outboxDir: environment.YORAITO_TALLY_OUTBOX_DIR.trim() } : {}),
    timeoutMs: Number(environment.YORAITO_TALLY_TIMEOUT_MS ?? 20_000),
  };
}

export function tallyCollectionReport(collection: string): string {
  const report = COLLECTION_ALIASES[collection];
  if (!report) throw new Error(`Unknown Tally collection: ${collection}. Use one of ${Object.keys(COLLECTION_ALIASES).join(", ")}.`);
  return report;
}

export function buildTallyExportRequest(input: { collection: string; company: string; from?: string; to?: string }): string {
  const from = input.from ? `<SVFROMDATE TYPE="Date">${escapeXml(input.from)}</SVFROMDATE>` : "";
  const to = input.to ? `<SVTODATE TYPE="Date">${escapeXml(input.to)}</SVTODATE>` : "";
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>${escapeXml(tallyCollectionReport(input.collection))}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(input.company)}</SVCURRENTCOMPANY>${from}${to}</STATICVARIABLES></REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>`;
}

export function buildTallyVoucherImport(input: { company: string; voucher: TallyVoucher; idempotencyKey: string }): string {
  const lines = input.voucher.lines.map((line) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(line.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${line.isDeemedPositive ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${line.amount.toFixed(2)}</AMOUNT>${line.narration ? `<NARRATION>${escapeXml(line.narration)}</NARRATION>` : ""}</ALLLEDGERENTRIES.LIST>`).join("");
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

export async function readTallyCollection(input: { collection: string; from?: string; to?: string; config?: TallyConfig }): Promise<TallyReadResult> {
  const config = input.config ?? tallyConfigFromEnv();
  if (config.mode === "file") {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    if (!config.xmlDir) throw new Error("Tally file mode needs a folder containing exported XML.");
    const name = `${input.collection}.xml`;
    const xml = await readFile(join(config.xmlDir, name), "utf8");
    return { ...(await parseTallyResponse(xml, input.collection)), company: config.company };
  }
  const xml = buildTallyExportRequest({ collection: input.collection, company: config.company, from: input.from, to: input.to });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(config.url, { method: "POST", headers: { "Content-Type": "text/xml" }, body: xml, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error(`Tally returned HTTP ${response.status}.`);
    return { ...(await parseTallyResponse(text, input.collection)), company: config.company };
  } finally { clearTimeout(timer); }
}

export async function writeTallyVoucher(input: { voucher: TallyVoucher; idempotencyKey?: string; config?: TallyConfig }): Promise<TallyWriteResult> {
  const config = input.config ?? tallyConfigFromEnv();
  const { createHash } = await import("node:crypto");
  const key = input.idempotencyKey?.trim() || createHash("sha256").update(JSON.stringify(input.voucher)).digest("hex");
  const { mkdir, readFile, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const idempotencyDir = config.outboxDir ?? process.env.YORAITO_TALLY_IDEMPOTENCY_DIR ?? config.xmlDir ?? tmpdir();
  const idempotencyFile = join(idempotencyDir, "posted.json");
  let posted: Record<string, TallyWriteResult> = {};
  try { posted = JSON.parse(await readFile(idempotencyFile, "utf8")); } catch { /* first write */ }
  if (posted[key]) return { ...posted[key]!, duplicate: true };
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(config.url, { method: "POST", headers: { "Content-Type": "text/xml" }, body: xml, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error(`Tally returned HTTP ${response.status}.`);
    const remember = async (result: TallyWriteResult) => {
      posted[key] = result;
      try { await mkdir(idempotencyDir, { recursive: true }); await writeFile(idempotencyFile, JSON.stringify(posted, null, 2), { mode: 0o600 }); } catch { /* receipt still returned */ }
    };
    // Decide from Tally's counters, not from words in the reply: a successful import says <ERRORS>0</ERRORS>.
    const reply = parseTallyImportReply(text);
    if (!reply) {
      // Tally answered without counters, so the voucher may or may not be in Tally. Keep the key so a retry does not post it twice.
      await remember({ ok: false, duplicate: false, idempotencyKey: key, mode: "http", response: text, confirmed: false });
      throw new Error(`Tally's reply does not say whether voucher ${key} was posted, so it will not be sent again under this key. Check Tally's Day Book, or read the vouchers back, before posting it under a new key. Reply: ${text.slice(0, 300)}`);
    }
    const refusal = tallyImportRefusal(reply);
    if (refusal) throw new Error(`Tally rejected the voucher: ${refusal}`);
    const result: TallyWriteResult = {
      ok: true, duplicate: false, idempotencyKey: key, mode: "http", response: text, confirmed: true,
      created: reply.created, altered: reply.altered, ...(reply.voucherId ? { voucherId: reply.voucherId } : {}),
    };
    await remember(result);
    return result;
  } finally { clearTimeout(timer); }
}
