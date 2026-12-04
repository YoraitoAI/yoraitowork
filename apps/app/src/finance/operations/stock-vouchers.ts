/**
 * Vouchers that put allocated cost on stock: `costing.stock_vouchers`.
 *
 * `costing.allocate` spreads costs over the lines of each document. When the lines are stock items (and batches), the
 * books need the same spread: for every cost, a journal that debits a ledger which adds the cost to stock, with the
 * amount split over the items and batches exactly as the allocation split it, and credits the ledger the cost was
 * held in (a prepaid or clearing account, a supplier). The value of each batch then ends up as the sum of its
 * purchase value and the costs posted to it, which is the allocation's total cost per line.
 *
 * This operation only builds the vouchers, in the shape `connector.tally.write` takes; it posts nothing. Each one goes
 * through an approval step before it is written.
 *
 * What a voucher takes:
 * - `heads`: allocation heads, added together (two costs held in one ledger can go in one voucher);
 * - `parts`: for pool heads, which parts of the pool: all of it, only the shares of a source (what came out of a
 *   shared cost, held until it is allocated), or only the fixed amounts (a document's own bills);
 * - `debit` and `credit`: the ledgers.
 * Line fields name the stock item and, when stock is batch-wise, the batch; the godown is a field or one name.
 *
 * Amounts are rounded to the cent per item and batch, and the rounding difference goes to the largest, so the items
 * add up to the voucher.
 */

import { z } from "zod";

import { tallyStockItemsProblem, type TallyStockItem, type TallyVoucher } from "../connectors/tally/client";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const partSchema = z.object({ label: z.string(), amount: z.number(), source: z.string().optional(), head: z.string().optional() });
const allocationDocumentSchema = z.object({
  name: z.string().min(1),
  pools: z.record(z.string(), z.number()).optional(),
  poolParts: z.record(z.string(), z.array(partSchema)).optional(),
  /** The document's totals: a voucher takes its amount from these, so it is the head's total and not the lines rounded one by one. */
  totals: z.object({ amounts: z.record(z.string(), z.number()) }).passthrough().optional(),
  lines: z.array(z.object({
    fields: z.record(z.string(), z.unknown()).optional(),
    quantity: z.number().optional(),
    amounts: z.record(z.string(), z.number()),
  }).passthrough()),
}).passthrough();

const postingSchema = z.object({
  /** Names the voucher in the narration and the result; defaults to the heads. */
  label: z.string().min(1).optional(),
  heads: z.array(z.string().min(1)).min(1),
  /** Pool heads only: all parts (default), only the shares of a source, or only the fixed amounts. */
  parts: z.enum(["all", "sources", "fixed"]).optional(),
  /** The ledger that adds the cost to stock (its inventory values are affected). */
  debit: z.string().min(1),
  /** The ledger the cost comes out of: where it was held, or who billed it. */
  credit: z.string().min(1),
});

export const stockVouchersInputSchema = z.object({
  /** The result of costing.allocate (its documents, with lines, amounts and pool parts). */
  allocation: z.object({ documents: z.array(allocationDocumentSchema).min(1) }).passthrough(),
  /** The line field with the stock item's name as the books know it. */
  item: z.object({ field: z.string().min(1) }),
  /** The line field with the batch, when stock is kept by batch. */
  batch: z.object({ field: z.string().min(1) }).optional(),
  /** The godown of every batch: a line field, or one name for all. */
  godown: z.union([z.object({ field: z.string().min(1) }), z.object({ name: z.string().min(1) })]).optional(),
  postings: z.array(postingSchema).min(1),
  voucher: z.object({
    type: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date as YYYY-MM-DD."),
    /** {document} and {posting} are replaced. */
    narration: z.string().min(1),
    /** {document} and {posting} are replaced. */
    reference: z.string().min(1).optional(),
    optional: z.boolean().optional(),
  }),
  /** Only these documents; all when left out. */
  documents: z.array(z.string().min(1)).optional(),
});
export type StockVouchersInput = z.infer<typeof stockVouchersInputSchema>;

const stockItemSchema = z.object({
  item: z.string(),
  amount: z.number(),
  batches: z.array(z.object({ batch: z.string(), amount: z.number(), godown: z.string().optional() })).optional(),
});
export const stockVouchersOutputSchema = z.object({
  vouchers: z.array(z.object({
    document: z.string(),
    posting: z.string(),
    amount: z.number(),
    /** A key for connector.tally.write, the same every time this voucher is built. */
    idempotencyKey: z.string(),
    voucher: z.object({
      date: z.string(),
      voucherType: z.string(),
      narration: z.string(),
      reference: z.string().optional(),
      optional: z.boolean().optional(),
      lines: z.array(z.object({ ledger: z.string(), amount: z.number(), isDeemedPositive: z.boolean(), items: z.array(stockItemSchema).optional() })),
    }),
  })),
  /** Per posting, the amount over all documents. */
  totals: z.record(z.string(), z.number()),
  issues: z.array(z.object({ document: z.string().optional(), posting: z.string().optional(), message: z.string() })),
});
export type StockVouchersOutput = z.infer<typeof stockVouchersOutputSchema>;

type Issue = StockVouchersOutput["issues"][number];
type Document = z.infer<typeof allocationDocumentSchema>;
type Posting = z.infer<typeof postingSchema>;

const cents = (value: number) => Math.round(value * 100);
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(document|posting)\}/g, (_, key: string) => values[key] ?? "");

/** The share of a pool head the posting takes on this document, or a reason it cannot be worked out. */
function partShare(doc: Document, head: string, parts: Posting["parts"]): number | string {
  if (!parts || parts === "all") return 1;
  const all = doc.poolParts?.[head];
  if (!all) {
    return doc.pools?.[head] !== undefined
      ? `the allocation does not list the parts of ${head}; run costing.allocate again to get them`
      : `${head} is not a pool on this document, so its parts cannot be chosen`;
  }
  const total = all.reduce((sum, part) => sum + part.amount, 0);
  if (total === 0) return 0;
  const taken = all.filter((part) => (parts === "sources" ? part.source !== undefined : part.source === undefined)).reduce((sum, part) => sum + part.amount, 0);
  return taken / total;
}

function text(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Spread a total in cents over amounts in cents that may not add up to it, putting the difference on the largest. */
function settle(entries: Array<{ key: string; exact: number }>, total: number): Map<string, number> {
  const out = new Map(entries.map((entry) => [entry.key, cents(entry.exact)]));
  const gap = total - [...out.values()].reduce((sum, value) => sum + value, 0);
  if (gap !== 0 && entries.length) {
    const largest = entries.reduce((best, entry) => (Math.abs(entry.exact) > Math.abs(best.exact) ? entry : best));
    out.set(largest.key, out.get(largest.key)! + gap);
  }
  return out;
}

export function buildStockVouchers(input: StockVouchersInput): StockVouchersOutput {
  const issues: Issue[] = [];
  const vouchers: StockVouchersOutput["vouchers"] = [];
  const totals: Record<string, number> = {};
  const labels = input.postings.map((posting) => posting.label ?? posting.heads.join(" + "));
  if (new Set(labels).size !== labels.length) throw new Error("Two postings have the same label; give each its own, so their vouchers can be told apart.");
  const wanted = input.documents ? new Set(input.documents) : undefined;
  if (wanted) for (const name of wanted) if (!input.allocation.documents.some((doc) => doc.name === name)) issues.push({ document: name, message: "Not in the allocation, so no voucher was built for it." });

  for (const doc of input.allocation.documents) {
    if (wanted && !wanted.has(doc.name)) continue;
    input.postings.forEach((posting, index) => {
      const label = labels[index]!;
      const note = (message: string) => issues.push({ document: doc.name, posting: label, message });
      const shares = new Map<string, number>();
      for (const head of posting.heads) {
        if (!doc.lines.some((line) => head in line.amounts)) { note(`${head} is not a head of this allocation, so nothing of it was posted.`); return; }
        const share = partShare(doc, head, posting.parts);
        if (typeof share === "string") { note(`No voucher: ${share}.`); return; }
        shares.set(head, share);
      }
      // Each line's amount for this posting, by stock item, batch and godown.
      const byKey = new Map<string, { item: string; batch?: string; godown?: string; exact: number }>();
      for (const [position, line] of doc.lines.entries()) {
        const exact = posting.heads.reduce((sum, head) => sum + (line.amounts[head] ?? 0) * shares.get(head)!, 0);
        if (exact === 0) continue;
        const item = text(line.fields?.[input.item.field]);
        if (!item) { note(`No voucher: line ${position + 1} has no ${input.item.field}, the stock item, and carries ${exact.toFixed(2)} of it.`); return; }
        const batch = input.batch ? text(line.fields?.[input.batch.field]) : undefined;
        if (input.batch && !batch) { note(`No voucher: line ${position + 1} (${item}) has no ${input.batch.field}, the batch.`); return; }
        const godown = !input.godown ? undefined : "name" in input.godown ? input.godown.name : text(line.fields?.[input.godown.field]) || undefined;
        const key = JSON.stringify([item, batch ?? null, godown ?? null]);
        const entry = byKey.get(key) ?? { item, ...(batch ? { batch } : {}), ...(godown ? { godown } : {}), exact: 0 };
        entry.exact += exact;
        byKey.set(key, entry);
      }
      // The document's head totals when the allocation gives them (each line was rounded on its own), else the lines.
      // Each head is rounded to the cent before the heads are added, as each is its own cost in the books.
      const total = doc.totals && posting.heads.every((head) => doc.totals!.amounts[head] !== undefined)
        ? posting.heads.reduce((sum, head) => sum + cents(doc.totals!.amounts[head]! * shares.get(head)!), 0)
        : cents([...byKey.values()].reduce((sum, entry) => sum + entry.exact, 0));
      if (total === 0) return;
      if (!byKey.size) { note(`No voucher: ${(total / 100).toFixed(2)} is on the document but on none of its lines.`); return; }
      if (total < 0) { note(`No voucher: the amount is negative (${(total / 100).toFixed(2)}), which takes cost off stock; post it by hand.`); return; }
      const settled = settle([...byKey.entries()].map(([key, entry]) => ({ key, exact: entry.exact })), total);
      const items = new Map<string, TallyStockItem & { amount: number }>();
      for (const [key, entry] of byKey) {
        const amount = settled.get(key)!;
        const item = items.get(entry.item) ?? { item: entry.item, amount: 0, ...(input.batch ? { batches: [] } : {}) };
        item.amount += amount;
        if (entry.batch) item.batches!.push({ batch: entry.batch, amount: amount / 100, ...(entry.godown ? { godown: entry.godown } : {}) });
        items.set(entry.item, item);
      }
      const stock = [...items.values()].map((item) => ({ ...item, amount: item.amount / 100 }));
      const values = { document: doc.name, posting: label };
      const voucher: TallyVoucher = {
        date: input.voucher.date,
        voucherType: input.voucher.type,
        narration: fill(input.voucher.narration, values),
        ...(input.voucher.reference ? { reference: fill(input.voucher.reference, values) } : {}),
        ...(input.voucher.optional !== undefined ? { optional: input.voucher.optional } : {}),
        lines: [
          { ledger: posting.debit, amount: -total / 100, isDeemedPositive: true, items: stock },
          { ledger: posting.credit, amount: total / 100, isDeemedPositive: false },
        ],
      };
      const problem = tallyStockItemsProblem(voucher);
      if (problem) throw new Error(`Document ${doc.name}, ${label}: ${problem}`);
      vouchers.push({
        document: doc.name,
        posting: label,
        amount: total / 100,
        idempotencyKey: `stock-cost:${doc.name}:${label}:${input.voucher.date}`,
        voucher: voucher as StockVouchersOutput["vouchers"][number]["voucher"],
      });
      totals[label] = Math.round(((totals[label] ?? 0) + total / 100) * 100) / 100;
    });
  }
  return { vouchers, totals, issues };
}

export const stockVouchersTool = defineFinanceTool({
  name: "costing.stock_vouchers",
  title: "Build vouchers that put allocated cost on stock items and batches",
  description: "From a costing.allocate result, build one journal per document and posting that debits a ledger adding cost to stock, split over the stock items (and batches, and godowns) exactly as the allocation split it, and credits the ledger the cost was held in or billed by. A posting names allocation heads (added together), which parts of a pool it takes (all, only shares of a source such as cost held in prepaid, or only fixed amounts), and the two ledgers. Line fields name the stock item and batch. Builds the vouchers in connector.tally.write's shape with an idempotency key each; posts nothing, so each voucher needs an approval step before it is written. Returns the vouchers, the total per posting and issues (lines with no item or batch, heads not in the allocation).",
  category: "calculation",
  sideEffect: "read",
  inputSchema: stockVouchersInputSchema,
  outputSchema: stockVouchersOutputSchema,
  async run(input) {
    return buildStockVouchers(input);
  },
});

export const stockVoucherOperations: FinanceTool[] = [stockVouchersTool];
