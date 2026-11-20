import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import icegateBillOfEntry from "../layouts/icegate-bill-of-entry.json";
import { layoutSpecSchema, readLayoutForm } from "./layout-form";
import { readPdfLines, type PdfPageLines } from "./pdf-words";

/**
 * Reads an Indian customs Bill of Entry as printed by ICEGATE (the "assessed copy" PDF): the header, the duty summary,
 * the airway bill and warehouse references, every invoice with its items, and each item's assessable value and duty by
 * head (BCD, social welfare surcharge, IGST, health cess and the rest). Into-bond (W), ex-bond (X) and home consumption
 * (H) bills share the layout.
 *
 * The layout is data: `layouts/icegate-bill-of-entry.json`, read by the generic form reader (`layout-form.ts`, also
 * the `document.read_layout` operation). This file only gives the result its typed shape. Totals are cross-checked by
 * the spec and any mismatch is reported, never smoothed.
 */

const MAX_BYTES = 10 * 1024 * 1024;

/** The ICEGATE layout, validated when the module loads so a broken spec fails at once, not on the first bill. */
export const icegateBillOfEntrySpec = layoutSpecSchema.parse(icegateBillOfEntry);

const dutyHeadSchema = z.object({
  head: z.string(),
  notification: z.string().optional(),
  notificationSerial: z.string().optional(),
  rate: z.number().optional(),
  amount: z.number().optional(),
  dutyForgone: z.number().optional(),
});

const invoiceItemSchema = z.object({
  serial: z.number().int(),
  cth: z.string().optional(),
  description: z.string(),
  unitPrice: z.number().optional(),
  quantity: z.number().optional(),
  unit: z.string().optional(),
  amount: z.number().optional(),
});

const invoiceSchema = z.object({
  serial: z.number().int(),
  invoiceNo: z.string(),
  invoiceDate: z.string().optional(),
  purchaseOrder: z.string().optional(),
  invoiceValue: z.number().optional(),
  currency: z.string().optional(),
  freight: z.number().optional(),
  insurance: z.string().optional(),
  terms: z.string().optional(),
  miscCharge: z.number().optional(),
  assessableValue: z.number().optional(),
  items: z.array(invoiceItemSchema),
});

const dutyItemSchema = z.object({
  invoiceSerial: z.number().int(),
  itemSerial: z.number().int(),
  cth: z.string().optional(),
  description: z.string(),
  unitPrice: z.number().optional(),
  quantity: z.number().optional(),
  unit: z.string().optional(),
  assessableValue: z.number().optional(),
  totalDuty: z.number().optional(),
  /** Duty heads with a notification, a rate or an amount, as printed (BCD, SWS, IGST, G. CESS, CHCESS, ...). */
  duties: z.array(dutyHeadSchema),
  bcd: z.number(),
  sws: z.number(),
  igst: z.number(),
  /** The CHCESS column, the health cess on medical devices. */
  healthCess: z.number(),
});

export const billOfEntrySchema = z.object({
  beNo: z.string(),
  beDate: z.string(),
  /** W into-bond (warehousing), X ex-bond, H home consumption, as printed. */
  beType: z.string(),
  kind: z.enum(["warehousing", "ex-bond", "home consumption", "other"]),
  portCode: z.string().optional(),
  iec: z.string().optional(),
  gstin: z.string().optional(),
  customsBrokerCode: z.string().optional(),
  counts: z.object({ invoices: z.number().optional(), items: z.number().optional(), containers: z.number().optional() }),
  packages: z.number().optional(),
  grossWeightKg: z.number().optional(),
  summary: z.object({
    bcd: z.number().optional(),
    sws: z.number().optional(),
    igst: z.number().optional(),
    healthCess: z.number().optional(),
    totalAssessableValue: z.number().optional(),
    totalDuty: z.number().optional(),
    interest: z.number().optional(),
    penalty: z.number().optional(),
    fine: z.number().optional(),
    totalAmount: z.number().optional(),
  }),
  airwayBill: z.object({
    igmNo: z.string().optional(),
    igmDate: z.string().optional(),
    inwardDate: z.string().optional(),
    mawbNo: z.string().optional(),
    mawbDate: z.string().optional(),
    hawbNo: z.string().optional(),
    hawbDate: z.string().optional(),
  }),
  /** Ex-bond: the warehousing bill of entry the goods are cleared from. */
  warehouse: z.object({ wbeNo: z.string().optional(), wbeDate: z.string().optional(), wbeSite: z.string().optional(), warehouseCode: z.string().optional() }),
  bond: z.object({ bondNo: z.string().optional(), port: z.string().optional(), bondCode: z.string().optional(), debitAmount: z.number().optional() }).optional(),
  challans: z.array(z.object({ serial: z.number().int(), challanNo: z.string(), paidOn: z.string().optional(), amount: z.number().optional() })),
  exchangeRates: z.array(z.object({ currency: z.string(), inr: z.number() })),
  invoiceList: z.array(z.object({ serial: z.number().int(), invoiceNo: z.string(), amount: z.number().optional(), currency: z.string().optional() })),
  invoices: z.array(invoiceSchema),
  items: z.array(dutyItemSchema),
  totals: z.object({ assessableValue: z.number(), totalDuty: z.number(), bcd: z.number(), sws: z.number(), igst: z.number(), healthCess: z.number() }),
});

export type BillOfEntry = z.infer<typeof billOfEntrySchema>;

/** Parse the positioned lines of an ICEGATE bill of entry. Throws when the pages are not one. */
export function parseBillOfEntry(pages: PdfPageLines[]): { billOfEntry: BillOfEntry; warnings: string[] } {
  const { data, warnings } = readLayoutForm(pages, icegateBillOfEntrySpec);
  return { billOfEntry: billOfEntrySchema.parse(data), warnings };
}

export const billOfEntryReadTool = defineFinanceTool({
  name: "document.bill_of_entry",
  title: "Read a customs bill of entry",
  description: "DEPRECATED: use document.read_layout with the layout spec (layouts/icegate-bill-of-entry.json), which returns the same data; this tool will be removed. Read an Indian customs bill of entry PDF printed from ICEGATE (into-bond W, ex-bond X or home consumption H): BE number, date and type, airway bill and IGM, the warehousing BE an ex-bond clears from, challans, exchange rates, every invoice and item, and per item the assessable value and duty by head (BCD, SWS, IGST, health cess). Values are read by position on the form; totals are checked against the printed summary and any mismatch is returned as a warning. Scanned copies are not read.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ path: z.string().min(1) }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    pages: z.number().int().nonnegative(),
    billOfEntry: billOfEntrySchema,
    warnings: z.array(z.string()),
  }),
  async run(input) {
    const { readFile, stat } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const size = (await stat(input.path)).size;
    if (size > MAX_BYTES) throw new Error(`The file is ${size} bytes; the limit for a bill of entry is ${MAX_BYTES}.`);
    const bytes = await readFile(input.path);
    const pages = await readPdfLines(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const { billOfEntry, warnings } = parseBillOfEntry(pages);
    return { path: input.path, sha256: createHash("sha256").update(bytes).digest("hex"), pages: pages.length, billOfEntry, warnings };
  },
});

export const billOfEntryOperations: FinanceTool[] = [billOfEntryReadTool];
