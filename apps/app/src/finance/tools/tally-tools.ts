import { z } from "zod";

import { readTallyCollection, TALLY_COLLECTIONS, tallyConfigFromEnv, writeTallyVoucher } from "../connectors/tally/client";
import { defineFinanceTool } from "./registry";

const batchSchema = z.object({
  batch: z.string().min(1),
  amount: z.number().nonnegative(),
  godown: z.string().optional(),
  quantity: z.number().optional(),
});

/** Part of a line that goes to a stock item (cost added to stock, or goods); amounts positive, on the line's side. */
const stockItemSchema = z.object({
  item: z.string().min(1),
  amount: z.number().nonnegative(),
  quantity: z.number().optional(),
  unit: z.string().optional(),
  rate: z.number().optional(),
  batches: z.array(batchSchema).optional(),
});

const lineSchema = z.object({
  ledger: z.string().min(1),
  amount: z.number(),
  isDeemedPositive: z.boolean().optional(),
  narration: z.string().optional(),
  items: z.array(stockItemSchema).optional(),
});

const voucherSchema = z.object({
  date: z.string().min(1),
  voucherType: z.string().min(1),
  narration: z.string().min(1),
  reference: z.string().optional(),
  partyLedger: z.string().optional(),
  lines: z.array(lineSchema).min(2),
  optional: z.boolean().optional(),
});

const tallyRead = defineFinanceTool({
  name: "connector.tally.read",
  title: "Read from Tally",
  description: "Read a Tally collection: through yoraito-core's Tally connector (yoraito-tally-mcp) in http mode, or from a folder of exported XML in file mode. Read-only. Collections: companies, groups, ledgers, stock-items (with aliases such as item codes), stock-groups, godowns, batches (http: give items, the stock item names; one row per batch and godown, with expiry), vouchers and day-book (http: give from and to; a current connector lists each voucher's stock items with their batches and godowns), sales-orders, purchase-orders, price-levels (file mode only for now).",
  category: "statements",
  sideEffect: "network",
  exposure: "internal",
  inputSchema: z.object({
    collection: z.enum(TALLY_COLLECTIONS),
    from: z.string().optional(),
    to: z.string().optional(),
    /** Batches: the stock items to read, by name as stock-items shows them. */
    items: z.array(z.string().min(1)).optional(),
  }),
  outputSchema: z.object({
    collection: z.string(),
    company: z.string(),
    records: z.array(z.record(z.string(), z.unknown())),
    raw: z.string().optional(),
  }),
  async run(input) {
    return readTallyCollection(input);
  },
});

const tallyHealth = defineFinanceTool({
  name: "connector.tally.health",
  title: "Check Tally",
  description: "Read the Tally company list as a health check. Read-only and never writes.",
  category: "statements",
  sideEffect: "network",
  exposure: "internal",
  inputSchema: z.object({}),
  outputSchema: z.object({ ok: z.boolean(), company: z.string(), latencyMs: z.number(), records: z.number().int().nonnegative(), error: z.string().optional() }),
  async run() {
    const started = Date.now();
    try {
      const config = tallyConfigFromEnv();
      const result = await readTallyCollection({ collection: "companies" });
      return { ok: true, company: config.company, latencyMs: Date.now() - started, records: result.records.length };
    } catch (error) {
      return { ok: false, company: process.env.YORAITO_TALLY_COMPANY ?? "", latencyMs: Date.now() - started, records: 0, error: error instanceof Error ? error.message : String(error) };
    }
  },
});

const tallyWrite = defineFinanceTool({
  name: "connector.tally.write",
  title: "Import a Tally voucher",
  description: "Import one approved optional voucher into Tally: through yoraito-core's Tally connector in http mode, or as import XML in the outbox folder in file mode. This is a write: every flow step using it must carry an approval gate. Line amounts follow Tally's import convention (negative is a debit). A line may carry stock items and batches (items, amounts positive on the line's side, adding up to the line): a journal line to a ledger that affects inventory values then adds the cost to those items and batches. Uses an idempotency key and reads the voucher back in http mode when readBack is true.",
  category: "workflow",
  sideEffect: "write",
  exposure: "internal",
  inputSchema: z.object({
    voucher: voucherSchema,
    idempotencyKey: z.string().min(1).optional(),
    readBack: z.boolean().default(true),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    duplicate: z.boolean(),
    idempotencyKey: z.string(),
    mode: z.enum(["http", "file"]),
    path: z.string().optional(),
    response: z.string().optional(),
    created: z.number().int().optional(),
    altered: z.number().int().optional(),
    voucherId: z.string().optional(),
    confirmed: z.boolean().optional(),
    readBackMatched: z.boolean().optional(),
  }),
  async run(input) {
    const result = await writeTallyVoucher({ voucher: input.voucher, idempotencyKey: input.idempotencyKey });
    if (result.mode === "file") return { ...result };
    if (!input.readBack) {
      // A voucher an earlier reply did not confirm is not done: a flow that only looks for an error must not take it for posted.
      if (result.confirmed === false) throw new Error(`Voucher ${result.idempotencyKey} is not confirmed in Tally: an earlier reply did not say it was posted. Run it again with readBack on to settle it, or check Tally's Day Book.`);
      return { ...result };
    }
    // The voucher carries this reference in Tally (the caller's own, or the idempotency key when none was given).
    const reference = input.voucher.reference ?? result.idempotencyKey;
    const readBack = await readTallyCollection({ collection: "vouchers", from: input.voucher.date, to: input.voucher.date });
    const matched = readBack.records.some((record) => String((record as Record<string, unknown>).reference ?? "") === reference);
    if (!matched) {
      throw new Error(result.confirmed === false
        ? `An earlier reply from Tally did not confirm voucher ${result.idempotencyKey}, and reading the vouchers back did not find it. Check Tally's Day Book; post it under a new key only if it is missing.`
        : `Tally accepted the voucher but reading it back did not find reference ${reference}. Treat this as unconfirmed.`);
    }
    // The voucher is in Tally: reading it back settles an earlier reply that did not say so.
    return { ...result, ok: true, readBackMatched: true };
  },
});

export const tallyTools = [tallyRead, tallyHealth, tallyWrite];
