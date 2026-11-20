import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { allocateCosts, type AllocationRequest } from "./allocation";
import { billOfEntryReadTool, billOfEntrySchema, type BillOfEntry } from "./bill-of-entry";

/**
 * Landed cost of goods cleared from a bonded warehouse (India: into-bond W bill, then one or more ex-bond X bills).
 *
 * This operation only maps bills of entry, the in-bond cost table and batch lines onto `costing.allocate`, where the
 * allocation and the workbook live. The rules below are that request's data, so a client that costs differently (a
 * different basis, IGST costed, more cost heads) calls `costing.allocate` from a flow with its own request instead of
 * changing code:
 * - each in-bond is a source; the ex-bond takes the share ex-bond ÷ in-bond assessable value;
 * - broker (in-bond charges × share + the ex-bond fee), freight and origin/destination charges (× share) are pools
 *   spread over the batch lines by purchase value;
 * - each bill item is a group: its assessable value, BCD, health cess and SWS are spread over that item's batches by
 *   purchase value; customs duty = BCD + health cess + SWS; IGST is shown but not costed (input credit).
 */

const docRef = z.object({ no: z.string().min(1), date: z.string().optional() });

const inBondSchema = z.object({
  beNo: z.string().min(1),
  beDate: z.string().optional(),
  /** Total assessable value of the into-bond bill (its printed summary). */
  assessableValue: z.number().positive(),
  /** Customs broker charges for the into-bond clearance, before GST. */
  cha: z.number().nonnegative(),
  /** Freight bill, before GST. */
  freight: z.number().nonnegative(),
  /** Origin, destination and other forwarder charges, before GST. */
  misc: z.number().nonnegative(),
  /** What earlier ex-bond bills (outside this workbook) already took from this in-bond. */
  allocatedBefore: z.object({
    assessableValue: z.number().nonnegative().optional(),
    cha: z.number().nonnegative().optional(),
    freight: z.number().nonnegative().optional(),
    misc: z.number().nonnegative().optional(),
  }).optional(),
  documents: z.object({ chaInvoice: docRef.optional() }).optional(),
});

/**
 * A batch line names its item on the bill either by serial numbers (invoice and item S.No in part III) or by the item code
 * printed at the start of the item's description, optionally with the invoice number when the code is on several invoices.
 */
const lineSchema = z.object({
  invoiceSerial: z.number().int().positive().optional(),
  itemSerial: z.number().int().positive().optional(),
  invoiceNo: z.string().optional(),
  batch: z.string().min(1),
  quantity: z.number().positive(),
  /** Defaults to the unit price on the bill of entry. */
  unitPrice: z.number().nonnegative().optional(),
  po: z.string().optional(),
  itemCode: z.string().optional(),
  itemName: z.string().optional(),
  hsn: z.string().optional(),
  expiry: z.string().optional(),
}).refine((line) => (line.invoiceSerial !== undefined && line.itemSerial !== undefined) || Boolean(line.itemCode), {
  message: "A batch line needs invoiceSerial and itemSerial, or the itemCode printed on the bill.",
});

const exBondSchema = z.object({
  /** The ex-bond bill as read by document.bill_of_entry, or the path of its PDF. */
  billOfEntry: billOfEntrySchema.optional(),
  billOfEntryPath: z.string().min(1).optional(),
  /** The broker's fee for this ex-bond clearance, before GST. */
  chaFee: z.number().nonnegative(),
  /** The broker's duty pass-through invoice; it should equal the bill's total duty. */
  dutyInvoiceAmount: z.number().nonnegative().optional(),
  documents: z.object({
    chaInvoice: docRef.optional(),
    dutyInvoice: docRef.optional(),
    freightInvoice: docRef.optional(),
    chargesInvoice: docRef.optional(),
  }).optional(),
  /** Batch lines: which batches (and quantities) make up each item on the bill. */
  lines: z.array(lineSchema).min(1),
}).refine((value) => Boolean(value.billOfEntry) !== Boolean(value.billOfEntryPath), { message: "Give either billOfEntry or billOfEntryPath for each ex-bond." });

const costSchema = z.object({ assessableValue: z.number(), cha: z.number(), freight: z.number(), misc: z.number() });

const outputSchema = z.object({
  path: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().nonnegative(),
  sheets: z.array(z.object({ name: z.string(), rows: z.number().int().nonnegative(), columns: z.number().int().nonnegative() })),
  exBonds: z.array(z.object({
    beNo: z.string(),
    beDate: z.string(),
    inBond: z.string().optional(),
    share: z.number(),
    lines: z.array(z.object({
      invoiceSerial: z.number().optional(),
      itemSerial: z.number().optional(),
      batch: z.string(),
      po: z.string().optional(),
      itemCode: z.string().optional(),
      quantity: z.number(),
      purchaseCost: z.number(),
      assessableValue: z.number(),
      duty: z.number(),
      cha: z.number(),
      freight: z.number(),
      misc: z.number(),
      totalCost: z.number(),
      unitCost: z.number(),
    })),
    totals: z.object({ purchaseCost: z.number(), assessableValue: z.number(), duty: z.number(), cha: z.number(), freight: z.number(), misc: z.number(), totalCost: z.number() }),
  })),
  inBonds: z.array(z.object({ beNo: z.string(), total: costSchema, allocatedBefore: costSchema, thisWorkbook: costSchema, remaining: costSchema })),
  issues: z.array(z.object({ exBond: z.string().optional(), inBond: z.string().optional(), message: z.string() })),
});

type InBond = z.infer<typeof inBondSchema>;
type ExBondInput = z.infer<typeof exBondSchema>;
type Line = z.infer<typeof lineSchema>;
type Issue = { document?: string; source?: string; message: string };

const HEADS: AllocationRequest["heads"] = [
  { id: "assessableValue", label: "Assessable value", from: "group", costed: false },
  { id: "bcd", label: "BCD", from: "group", costed: false },
  { id: "healthCess", label: "Health cess", from: "group", costed: false },
  { id: "sws", label: "SWS", from: "group", costed: false },
  { id: "duty", label: "Customs duty", from: "sum", of: ["bcd", "healthCess", "sws"] },
  { id: "igst", label: "IGST (not costed)", from: "group", costed: false, inLines: false },
  { id: "cha", label: "Broker", from: "pool" },
  { id: "freight", label: "Freight", from: "pool" },
  { id: "misc", label: "Origin and destination", from: "pool" },
];

const COLUMNS: AllocationRequest["columns"] = {
  line: [
    { field: "po", label: "PO No." }, { field: "invoiceNo", label: "Invoice No." }, { field: "item", label: "Item" },
    { field: "batch", label: "Batch No." }, { field: "itemCode", label: "Item code" }, { field: "hsn", label: "HSN" },
    { field: "expiry", label: "Expiry" },
  ],
  group: [{ field: "description", label: "Description" }, { field: "cth", label: "CTH" }],
};

const groupKey = (invoiceSerial: number, itemSerial: number) => `${invoiceSerial}/${itemSerial}`;

/** One ex-bond bill as a document of the allocation request, and the issues only this mapping can see. */
function exBondDocument(input: ExBondInput, be: BillOfEntry, inBond: InBond | undefined, issues: Issue[]): AllocationRequest["documents"][number] {
  const issue = (message: string) => issues.push({ document: be.beNo, message });
  if (be.kind !== "ex-bond") issue(`Bill ${be.beNo} is a ${be.kind} bill (type ${be.beType}), not an ex-bond bill.`);
  const inBondNo = be.warehouse.wbeNo;
  if (!inBondNo) issue("The bill does not name the warehousing bill it clears from.");
  else if (!inBond) issue(`In-bond ${inBondNo} is not in the in-bond cost table, so no in-bond costs were allocated.`);
  if (input.chaFee === 0) issue("No ex-bond broker fee was given; the broker's ex-bond invoice may be missing.");
  if (input.dutyInvoiceAmount === undefined) issue("No broker duty invoice amount was given to check against the bill's total duty.");

  const invoiceNoOf = (serial: number) => be.invoices.find((invoice) => invoice.serial === serial)?.invoiceNo;
  const find = (line: Line): BillOfEntry["items"][number] | undefined => {
    if (line.invoiceSerial !== undefined && line.itemSerial !== undefined) {
      const item = be.items.find((candidate) => candidate.invoiceSerial === line.invoiceSerial && candidate.itemSerial === line.itemSerial);
      if (!item) issue(`Batch ${line.batch} points at invoice ${line.invoiceSerial} item ${line.itemSerial}, which is not on the bill; it carries no assessable value or duty.`);
      return item;
    }
    const code = line.itemCode!.trim().toUpperCase();
    const matches = be.items.filter((item) => item.description.trim().toUpperCase().split(/\s+/)[0] === code
      && (!line.invoiceNo || invoiceNoOf(item.invoiceSerial) === line.invoiceNo.trim()));
    if (matches.length === 1) return matches[0];
    issue(matches.length
      ? `Batch ${line.batch}: item ${line.itemCode} is on ${matches.length} invoices of the bill; give invoiceNo or the serial numbers. It carries no assessable value or duty.`
      : `Batch ${line.batch}: no item on the bill starts with ${line.itemCode}${line.invoiceNo ? ` on invoice ${line.invoiceNo}` : ""}; it carries no assessable value or duty.`);
    return undefined;
  };

  const exAssessable = be.summary.totalAssessableValue ?? be.totals.assessableValue;
  const doc = (ref: { no: string; date?: string } | undefined) => [ref?.no ?? null, ref?.date ?? null];
  const fromInBond = (label: string, head: string) => (inBond ? [{ label, source: inBond.beNo, head }] : []);
  return {
    name: be.beNo,
    title: `Landed cost: ex-bond ${be.beNo} of ${be.beDate}${inBondNo ? `, from in-bond ${inBondNo}` : ""}`,
    info: [
      [null, null, "Ex-bond", null, "In-bond"],
      ["Document", null, "No.", "Date", "No.", "Date"],
      ["Bill of entry", null, be.beNo, be.beDate, inBondNo ?? null, be.warehouse.wbeDate ?? inBond?.beDate ?? null],
      ["Broker invoice (service)", null, ...doc(input.documents?.chaInvoice), ...doc(inBond?.documents?.chaInvoice)],
      ["Broker invoice (duty)", null, ...doc(input.documents?.dutyInvoice), "Amount", input.dutyInvoiceAmount ?? null],
      ["Freight invoice", null, ...doc(input.documents?.freightInvoice)],
      ["Origin and destination charges", null, ...doc(input.documents?.chargesInvoice)],
      ["HAWB", null, be.airwayBill.hawbNo ?? null, null, "Challan", be.challans.map((challan) => challan.challanNo).join(", ") || null],
    ],
    shares: inBond ? [{ source: inBond.beNo, of: "assessableValue", amount: exAssessable }] : [],
    pools: [
      { head: "cha", parts: [...fromInBond("Broker (in-bond)", "cha"), { label: "Broker (ex-bond fee)", amount: input.chaFee }] },
      { head: "freight", parts: fromInBond("Freight", "freight") },
      { head: "misc", parts: fromInBond("Origin and destination charges", "misc") },
    ],
    groups: be.items.map((item) => ({
      key: groupKey(item.invoiceSerial, item.itemSerial),
      label: `Invoice ${item.invoiceSerial} item ${item.itemSerial}`,
      ...(item.quantity !== undefined ? { quantity: item.quantity } : {}),
      fields: { description: item.description, cth: item.cth ?? null },
      amounts: { assessableValue: item.assessableValue ?? 0, bcd: item.bcd, healthCess: item.healthCess, sws: item.sws, igst: item.igst },
    })),
    lines: input.lines.map((line) => {
      const item = find(line);
      const unitPrice = line.unitPrice ?? item?.unitPrice;
      if (unitPrice === undefined) issue(`Batch ${line.batch} has no unit price and the bill gives none.`);
      const invoiceSerial = item?.invoiceSerial ?? line.invoiceSerial;
      return {
        ...(item ? { group: groupKey(item.invoiceSerial, item.itemSerial) } : {}),
        quantity: line.quantity,
        unitPrice: unitPrice ?? 0,
        fields: {
          po: line.po ?? null,
          invoiceNo: (invoiceSerial === undefined ? undefined : invoiceNoOf(invoiceSerial)) ?? line.invoiceNo ?? null,
          item: line.itemName ?? item?.description ?? null,
          batch: line.batch,
          itemCode: line.itemCode ?? null,
          hsn: line.hsn ?? item?.cth ?? null,
          expiry: line.expiry ?? null,
          invoiceSerial: invoiceSerial ?? null,
          itemSerial: item?.itemSerial ?? line.itemSerial ?? null,
        },
      };
    }),
    checks: [
      { label: "Customs duty costed = BCD + health cess + SWS on the bill", actual: { sum: "duty" }, expected: be.totals.bcd + be.totals.healthCess + be.totals.sws, tolerance: 1 },
      {
        label: "Broker duty invoice = the bill's total duty",
        ...(input.dutyInvoiceAmount !== undefined ? { actual: input.dutyInvoiceAmount } : {}),
        expected: be.summary.totalDuty ?? be.totals.totalDuty,
        tolerance: 1,
      },
    ],
  };
}

type SourceHeads = Record<string, { total: number; allocatedBefore: number; thisWorkbook: number; remaining: number }>;
const costs = (heads: SourceHeads, key: "total" | "allocatedBefore" | "thisWorkbook" | "remaining") =>
  ({ assessableValue: heads.assessableValue![key], cha: heads.cha![key], freight: heads.freight![key], misc: heads.misc![key] });

export const landedCostRegisterTool = defineFinanceTool({
  name: "costing.ex_bond_register",
  title: "Build an ex-bond landed cost register",
  description: "DEPRECATED: build a costing.allocate request instead (the rules are data there); this preset will be removed. Landed cost per batch for goods cleared from an Indian bonded warehouse; a preset of costing.allocate. Input: the in-bond cost table (assessable value, broker, freight and origin/destination charges before GST per into-bond bill), and per ex-bond bill its bill of entry (from document.bill_of_entry, or the PDF path), the broker's ex-bond fee, the broker's duty invoice amount and the batch lines (invoice and item serial on the bill, or the item code, batch, quantity). In-bond costs are shared by ex-bond ÷ in-bond assessable value and, with the fee, spread over batches by purchase cost; assessable value and duty (BCD, health cess, SWS; not IGST) come from the bill per item. Writes an .xlsx with one sheet per ex-bond in live formulas and a Checks sheet, and returns the per-batch costs and every issue found. For other rules, call costing.allocate.",
  category: "calculation",
  sideEffect: "artifact",
  inputSchema: z.object({
    path: z.string().min(1).regex(/\.xlsx$/i, "The register is written as an .xlsx file."),
    title: z.string().optional(),
    inBonds: z.array(inBondSchema),
    exBonds: z.array(exBondSchema).min(1),
  }),
  outputSchema,
  async run(input) {
    const issues: Issue[] = [];
    const inBonds = new Map<string, InBond>();
    for (const inBond of input.inBonds) {
      if (inBonds.has(inBond.beNo)) throw new Error(`In-bond ${inBond.beNo} is listed twice in the cost table.`);
      inBonds.set(inBond.beNo, inBond);
    }
    const bills: BillOfEntry[] = [];
    const documents: AllocationRequest["documents"] = [];
    const seen = new Set<string>();
    for (const exBond of input.exBonds) {
      let be = exBond.billOfEntry;
      if (!be) {
        const read = await billOfEntryReadTool.run({ path: exBond.billOfEntryPath! }) as { billOfEntry: BillOfEntry; warnings: string[] };
        be = read.billOfEntry;
        for (const warning of read.warnings) issues.push({ document: be.beNo, message: `Reading the bill: ${warning}` });
      }
      if (seen.has(be.beNo)) throw new Error(`Ex-bond ${be.beNo} is listed twice.`);
      seen.add(be.beNo);
      bills.push(be);
      documents.push(exBondDocument(exBond, be, be.warehouse.wbeNo ? inBonds.get(be.warehouse.wbeNo) : undefined, issues));
    }
    const result = await allocateCosts({
      path: input.path,
      title: input.title ?? "Landed cost register",
      basis: "value",
      heads: HEADS,
      columns: COLUMNS,
      sources: input.inBonds.map((inBond) => ({
        id: inBond.beNo,
        label: `In-bond ${inBond.beNo}`,
        amounts: { assessableValue: inBond.assessableValue, cha: inBond.cha, freight: inBond.freight, misc: inBond.misc },
        ...(inBond.allocatedBefore
          ? { allocatedBefore: Object.fromEntries(Object.entries(inBond.allocatedBefore).filter((entry): entry is [string, number] => entry[1] !== undefined)) }
          : {}),
      })),
      documents,
    }, issues);
    return {
      path: result.path,
      sha256: result.sha256,
      bytes: result.bytes,
      sheets: result.sheets,
      exBonds: result.documents.map((doc, index) => {
        const be = bills[index]!;
        const inBond = be.warehouse.wbeNo;
        return {
          beNo: be.beNo,
          beDate: be.beDate,
          ...(inBond ? { inBond } : {}),
          share: inBond ? doc.shares[inBond] ?? 0 : 0,
          lines: doc.lines.map((line) => ({
            ...(typeof line.fields.invoiceSerial === "number" ? { invoiceSerial: line.fields.invoiceSerial } : {}),
            ...(typeof line.fields.itemSerial === "number" ? { itemSerial: line.fields.itemSerial } : {}),
            batch: String(line.fields.batch),
            ...(line.fields.po ? { po: String(line.fields.po) } : {}),
            ...(line.fields.itemCode ? { itemCode: String(line.fields.itemCode) } : {}),
            quantity: line.quantity,
            purchaseCost: line.purchaseValue,
            assessableValue: line.amounts.assessableValue!,
            duty: line.amounts.duty!,
            cha: line.amounts.cha!,
            freight: line.amounts.freight!,
            misc: line.amounts.misc!,
            totalCost: line.totalCost,
            unitCost: line.unitCost,
          })),
          totals: {
            purchaseCost: doc.totals.purchaseValue,
            assessableValue: doc.totals.amounts.assessableValue!,
            duty: doc.totals.amounts.duty!,
            cha: doc.totals.amounts.cha!,
            freight: doc.totals.amounts.freight!,
            misc: doc.totals.amounts.misc!,
            totalCost: doc.totals.totalCost,
          },
        };
      }),
      inBonds: result.sources.map((source) => ({
        beNo: source.id,
        total: costs(source.heads, "total"),
        allocatedBefore: costs(source.heads, "allocatedBefore"),
        thisWorkbook: costs(source.heads, "thisWorkbook"),
        remaining: costs(source.heads, "remaining"),
      })),
      issues: result.issues.map((issue) => ({ ...(issue.document ? { exBond: issue.document } : {}), ...(issue.source ? { inBond: issue.source } : {}), message: issue.message })),
    };
  },
});

export const landedCostOperations: FinanceTool[] = [landedCostRegisterTool];
