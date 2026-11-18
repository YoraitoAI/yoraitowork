import { z } from "zod";

import { readTallyCollection, tallyConfigFromEnv, writeTallyVoucher } from "../connectors/tally/client";
import { defineFinanceTool } from "./registry";

const lineSchema = z.object({
  ledger: z.string().min(1),
  amount: z.number(),
  isDeemedPositive: z.boolean().optional(),
  narration: z.string().optional(),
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
  description: "Read a Tally collection through the configured HTTP/XML gateway or an exported XML folder. Read-only. Collections: companies, groups, ledgers, stock-items, stock-groups, batches, godowns, price-levels, sales-orders, purchase-orders, vouchers, day-book.",
  category: "statements",
  sideEffect: "network",
  exposure: "internal",
  inputSchema: z.object({
    collection: z.enum(["companies", "groups", "ledgers", "stock-items", "stock-groups", "batches", "godowns", "price-levels", "sales-orders", "purchase-orders", "vouchers", "day-book"]),
    from: z.string().optional(),
    to: z.string().optional(),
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
  description: "Import one approved optional voucher into Tally. This is a write: every flow step using it must carry an approval gate. Uses an idempotency key and reads the voucher back in HTTP mode when readBack is true.",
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
    if (result.mode === "file" || !input.readBack) return { ...result };
    const readBack = await readTallyCollection({ collection: "vouchers", from: input.voucher.date, to: input.voucher.date });
    const matched = readBack.records.some((record) => JSON.stringify(record).includes(result.idempotencyKey));
    if (!matched) {
      throw new Error(result.confirmed === false
        ? `An earlier reply from Tally did not confirm voucher ${result.idempotencyKey}, and reading the vouchers back did not find it. Check Tally's Day Book; post it under a new key only if it is missing.`
        : `Tally accepted the voucher but reading it back did not find reference ${result.idempotencyKey}. Treat this as unconfirmed.`);
    }
    // The voucher is in Tally: reading it back settles an earlier reply that did not say so.
    return { ...result, ok: true, readBackMatched: true };
  },
});

export const tallyTools = [tallyRead, tallyHealth, tallyWrite];
