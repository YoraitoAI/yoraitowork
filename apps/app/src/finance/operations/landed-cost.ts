import { z } from "zod";

import { writeXlsxWorkbook, type XlsxCellInput } from "@openwork/workbook";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { billOfEntryReadTool, billOfEntrySchema, type BillOfEntry } from "./bill-of-entry";

/**
 * Landed cost of goods cleared from a bonded warehouse (India: into-bond W bill, then one or more ex-bond X bills).
 *
 * Per ex-bond bill, as importers cost it today:
 * - share = ex-bond assessable value ÷ in-bond assessable value;
 * - in-bond costs (customs broker, freight, origin and destination charges; all before GST) × share, plus the broker's
 *   ex-bond fee, are spread over the batch lines by purchase cost;
 * - each item's assessable value and duty (BCD, health cess, social welfare surcharge) come from the ex-bond bill and are
 *   spread over that item's batch lines by purchase cost. IGST is not costed (it is claimed as input credit).
 *
 * The workbook has one sheet per ex-bond with live formulas, so an accountant can follow every figure, and a Checks sheet.
 * Every formula carries the value computed here, so previews and later steps see the numbers without recalculating.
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
type Issue = { exBond?: string; inBond?: string; message: string };
type Costs = z.infer<typeof costSchema>;

const f = (formula: string, value: number | string | boolean): XlsxCellInput => ({ formula, value });
const sheetRef = (name: string) => `'${name.replace(/'/g, "''")}'`;
const money = (value: number) => Math.round(value * 100) / 100;
const fmt = (value: number) => money(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Rows of the fixed part of an ex-bond sheet (1-based), so formulas and the Checks sheet can point at them. */
const ROW = { costHead: 13, assessable: 14, cha: 15, chaFee: 16, freight: 17, misc: 18, itemsTitle: 20, itemsHead: 21 };

type Built = {
  sheet: { name: string; header: false; rows: XlsxCellInput[][] };
  summary: z.infer<typeof outputSchema>["exBonds"][number];
  /** Cells the Checks sheet refers to. */
  refs: { exAssessable: string; cha: string; freight: string; misc: string; dutyTotal: string; beDuty: number; beCostedDuty: number };
};

function buildExBond(input: ExBondInput, be: BillOfEntry, inBond: InBond | undefined, title: string, issues: Issue[]): Built {
  const name = be.beNo;
  const issue = (message: string) => issues.push({ exBond: be.beNo, message });
  if (be.kind !== "ex-bond") issue(`Bill ${be.beNo} is a ${be.kind} bill (type ${be.beType}), not an ex-bond bill.`);
  const inBondNo = be.warehouse.wbeNo;
  if (!inBondNo) issue("The bill does not name the warehousing bill it clears from.");
  else if (!inBond) issue(`In-bond ${inBondNo} is not in the in-bond cost table, so no in-bond costs were allocated.`);

  // In-bond share. The printed summary is what importers divide by; fall back to the items when it is missing.
  const exAssessable = be.summary.totalAssessableValue ?? be.totals.assessableValue;
  const share = inBond ? exAssessable / inBond.assessableValue : 0;
  const cha = inBond ? inBond.cha * share : 0;
  const freight = inBond ? inBond.freight * share : 0;
  const misc = inBond ? inBond.misc * share : 0;
  const chaTotal = cha + input.chaFee;
  if (input.chaFee === 0) issue("No ex-bond broker fee was given; the broker's ex-bond invoice may be missing.");
  if (input.dutyInvoiceAmount === undefined) issue("No broker duty invoice amount was given to check against the bill's total duty.");
  else if (be.summary.totalDuty !== undefined && Math.abs(input.dutyInvoiceAmount - be.summary.totalDuty) > 1) {
    issue(`The broker's duty invoice (${fmt(input.dutyInvoiceAmount)}) does not match the bill's total duty (${fmt(be.summary.totalDuty)}).`);
  }

  // Items and their batch lines.
  const key = (invoice: number, item: number) => `${invoice}/${item}`;
  type ItemEntry = { item: BillOfEntry["items"][number]; lines: BatchRow[] };
  type BatchRow = { line: Line; unitPrice: number; entry: ItemEntry | undefined };
  const items: ItemEntry[] = be.items.map((item) => ({ item, lines: [] }));
  const byKey = new Map(items.map((entry) => [key(entry.item.invoiceSerial, entry.item.itemSerial), entry]));
  const invoiceNoOf = (serial: number) => be.invoices.find((invoice) => invoice.serial === serial)?.invoiceNo;
  const find = (line: Line): ItemEntry | undefined => {
    if (line.invoiceSerial !== undefined && line.itemSerial !== undefined) {
      const entry = byKey.get(key(line.invoiceSerial, line.itemSerial));
      if (!entry) issue(`Batch ${line.batch} points at invoice ${line.invoiceSerial} item ${line.itemSerial}, which is not on the bill; it carries no assessable value or duty.`);
      return entry;
    }
    const code = line.itemCode!.trim().toUpperCase();
    const matches = items.filter((entry) => entry.item.description.trim().toUpperCase().split(/\s+/)[0] === code
      && (!line.invoiceNo || invoiceNoOf(entry.item.invoiceSerial) === line.invoiceNo.trim()));
    if (matches.length === 1) return matches[0];
    issue(matches.length
      ? `Batch ${line.batch}: item ${line.itemCode} is on ${matches.length} invoices of the bill; give invoiceNo or the serial numbers. It carries no assessable value or duty.`
      : `Batch ${line.batch}: no item on the bill starts with ${line.itemCode}${line.invoiceNo ? ` on invoice ${line.invoiceNo}` : ""}; it carries no assessable value or duty.`);
    return undefined;
  };
  const lines = input.lines.map((line): BatchRow => {
    const entry = find(line);
    const unitPrice = line.unitPrice ?? entry?.item.unitPrice;
    if (unitPrice === undefined) issue(`Batch ${line.batch} has no unit price and the bill gives none.`);
    const row: BatchRow = { line, unitPrice: unitPrice ?? 0, entry };
    entry?.lines.push(row);
    return row;
  });
  for (const { item, lines: itemLines } of items) {
    const quantity = itemLines.reduce((sum, row) => sum + row.line.quantity, 0);
    if (!itemLines.length) issue(`Invoice ${item.invoiceSerial} item ${item.itemSerial} on the bill has no batch lines; its duty is not costed.`);
    else if (item.quantity !== undefined && Math.abs(quantity - item.quantity) > 1e-9) issue(`Invoice ${item.invoiceSerial} item ${item.itemSerial}: the batches add up to ${quantity}, the bill to ${item.quantity}.`);
  }

  // Layout rows.
  const itemFirst = ROW.itemsHead + 1;
  const itemLast = itemFirst + items.length - 1;
  const itemTotal = itemLast + 1;
  const lineTitle = itemTotal + 2;
  const lineHead = lineTitle + 1;
  const lineFirst = lineHead + 1;
  const lineLast = lineFirst + lines.length - 1;
  const lineTotal = lineLast + 1;
  const itemRow = new Map(items.map((entry, index) => [entry, itemFirst + index]));
  const L = (column: string) => `$${column}$${lineFirst}:$${column}$${lineLast}`;

  // Numbers (the cached values of every formula).
  const purchaseOf = (row: BatchRow) => row.line.quantity * row.unitPrice;
  const itemPurchase = new Map(items.map((entry) => [entry, entry.lines.reduce((sum, row) => sum + purchaseOf(row), 0)]));
  const purchaseTotal = lines.reduce((sum, row) => sum + purchaseOf(row), 0);
  const part = (row: BatchRow, amount: number | undefined) => {
    const base = row.entry ? itemPurchase.get(row.entry)! : 0;
    return row.entry && base > 0 ? (amount ?? 0) * purchaseOf(row) / base : 0;
  };
  const spread = (row: BatchRow, amount: number) => (purchaseTotal > 0 ? amount * purchaseOf(row) / purchaseTotal : 0);
  const computed = lines.map((row) => {
    const item = row.entry?.item;
    const assessable = part(row, item?.assessableValue);
    const bcd = part(row, item?.bcd);
    const health = part(row, item?.healthCess);
    const sws = part(row, item?.sws);
    const duty = bcd + health + sws;
    const lineCha = spread(row, chaTotal);
    const lineFreight = spread(row, freight);
    const lineMisc = spread(row, misc);
    const total = purchaseOf(row) + duty + lineCha + lineFreight + lineMisc;
    return { purchase: purchaseOf(row), assessable, bcd, health, sws, duty, cha: lineCha, freight: lineFreight, misc: lineMisc, total };
  });
  const sum = (pickValue: (value: (typeof computed)[number]) => number) => computed.reduce((total, value) => total + pickValue(value), 0);

  const rows: XlsxCellInput[][] = [];
  const set = (row: number, cells: XlsxCellInput[]) => { while (rows.length < row) rows.push([]); rows[row - 1] = cells; };
  const doc = (ref: { no: string; date?: string } | undefined) => [ref?.no ?? null, ref?.date ?? null];
  set(1, [title]);
  set(2, [`Landed cost: ex-bond ${be.beNo} of ${be.beDate}${inBondNo ? `, from in-bond ${inBondNo}` : ""}`]);
  set(4, [null, null, "Ex-bond", null, "In-bond"]);
  set(5, ["Document", null, "No.", "Date", "No.", "Date"]);
  set(6, ["Bill of entry", null, be.beNo, be.beDate, inBondNo ?? null, be.warehouse.wbeDate ?? inBond?.beDate ?? null]);
  set(7, ["Broker invoice (service)", null, ...doc(input.documents?.chaInvoice), ...doc(inBond?.documents?.chaInvoice)]);
  set(8, ["Broker invoice (duty)", null, ...doc(input.documents?.dutyInvoice), "Amount", input.dutyInvoiceAmount ?? null]);
  set(9, ["Freight invoice", null, ...doc(input.documents?.freightInvoice)]);
  set(10, ["Origin and destination charges", null, ...doc(input.documents?.chargesInvoice)]);
  set(11, ["HAWB", null, be.airwayBill.hawbNo ?? null, null, "Challan", be.challans.map((challan) => challan.challanNo).join(", ") || null]);

  set(ROW.costHead, ["In-bond cost (before GST)", null, "In-bond", null, "Share", "This ex-bond"]);
  set(ROW.assessable, ["Assessable value", null, inBond?.assessableValue ?? null, null, f(`IF(C${ROW.assessable}=0,0,F${ROW.assessable}/C${ROW.assessable})`, share), exAssessable]);
  set(ROW.cha, ["Broker (in-bond)", null, inBond?.cha ?? null, null, null, f(`C${ROW.cha}*$E$${ROW.assessable}`, cha)]);
  set(ROW.chaFee, ["Broker (ex-bond fee)", null, null, null, null, input.chaFee]);
  set(ROW.freight, ["Freight", null, inBond?.freight ?? null, null, null, f(`C${ROW.freight}*$E$${ROW.assessable}`, freight)]);
  set(ROW.misc, ["Origin and destination charges", null, inBond?.misc ?? null, null, null, f(`C${ROW.misc}*$E$${ROW.assessable}`, misc)]);

  set(ROW.itemsTitle, ["Items on the bill of entry (duty from the bill; IGST is not costed)"]);
  set(ROW.itemsHead, ["Invoice S.No", "Item S.No", "Description", "CTH", "Quantity (bill)", "Quantity (batches)", "Assessable value", "BCD", "Health cess", "SWS", "IGST", "Purchase cost (batches)"]);
  items.forEach((entry, index) => {
    const r = itemFirst + index;
    const { item } = entry;
    set(r, [
      item.invoiceSerial, item.itemSerial, item.description, item.cth ?? null, item.quantity ?? null,
      f(`SUMIFS(${L("J")},${L("A")},A${r},${L("B")},B${r})`, entry.lines.reduce((total, row) => total + row.line.quantity, 0)),
      item.assessableValue ?? null, item.bcd, item.healthCess, item.sws, item.igst,
      f(`SUMIFS(${L("L")},${L("A")},A${r},${L("B")},B${r})`, itemPurchase.get(entry)!),
    ]);
  });
  const itemSum = (column: string, value: number) => f(`SUM(${column}${itemFirst}:${column}${itemLast})`, value);
  set(itemTotal, [
    "Total", null, null, null, null, null,
    itemSum("G", be.items.reduce((total, item) => total + (item.assessableValue ?? 0), 0)),
    itemSum("H", be.totals.bcd), itemSum("I", be.totals.healthCess), itemSum("J", be.totals.sws), itemSum("K", be.totals.igst),
    itemSum("L", [...itemPurchase.values()].reduce((total, value) => total + value, 0)),
  ]);

  set(lineTitle, ["Batches"]);
  set(lineHead, ["Invoice S.No", "Item S.No", "PO No.", "Invoice No.", "Item", "Batch No.", "Item code", "HSN", "Expiry", "Quantity", "Unit price", "Purchase cost", "Assessable value", "BCD", "Health cess", "SWS", "Customs duty", "Broker", "Freight", "Origin and destination", "Total cost", "Cost per unit"]);
  lines.forEach((row, index) => {
    const r = lineFirst + index;
    const value = computed[index]!;
    const ir = row.entry ? itemRow.get(row.entry)! : undefined;
    const fromItem = (column: string, amount: number) => (ir ? f(`IF($L$${ir}=0,0,$${column}$${ir}*L${r}/$L$${ir})`, amount) : 0);
    const spreadCell = (cells: string, amount: number) => f(`IF($L$${lineTotal}=0,0,(${cells})*L${r}/$L$${lineTotal})`, amount);
    const invoiceSerial = row.entry?.item.invoiceSerial ?? row.line.invoiceSerial ?? null;
    set(r, [
      invoiceSerial, row.entry?.item.itemSerial ?? row.line.itemSerial ?? null, row.line.po ?? null,
      (invoiceSerial === null ? undefined : invoiceNoOf(invoiceSerial)) ?? row.line.invoiceNo ?? null,
      row.line.itemName ?? row.entry?.item.description ?? null, row.line.batch, row.line.itemCode ?? null, row.line.hsn ?? row.entry?.item.cth ?? null, row.line.expiry ?? null,
      row.line.quantity, row.unitPrice, f(`J${r}*K${r}`, value.purchase),
      fromItem("G", value.assessable), fromItem("H", value.bcd), fromItem("I", value.health), fromItem("J", value.sws),
      f(`N${r}+O${r}+P${r}`, value.duty),
      spreadCell(`$F$${ROW.cha}+$F$${ROW.chaFee}`, value.cha),
      spreadCell(`$F$${ROW.freight}`, value.freight),
      spreadCell(`$F$${ROW.misc}`, value.misc),
      f(`L${r}+Q${r}+R${r}+S${r}+T${r}`, value.total),
      f(`IF(J${r}=0,0,U${r}/J${r})`, row.line.quantity ? value.total / row.line.quantity : 0),
    ]);
  });
  const lineSum = (column: string, value: number) => f(`SUM(${column}${lineFirst}:${column}${lineLast})`, value);
  const totals = {
    purchaseCost: sum((value) => value.purchase),
    assessableValue: sum((value) => value.assessable),
    duty: sum((value) => value.duty),
    cha: sum((value) => value.cha),
    freight: sum((value) => value.freight),
    misc: sum((value) => value.misc),
    totalCost: sum((value) => value.total),
  };
  set(lineTotal, [
    "Total", null, null, null, null, null, null, null, null,
    lineSum("J", lines.reduce((total, row) => total + row.line.quantity, 0)), null,
    lineSum("L", totals.purchaseCost), lineSum("M", totals.assessableValue),
    lineSum("N", sum((value) => value.bcd)), lineSum("O", sum((value) => value.health)), lineSum("P", sum((value) => value.sws)),
    lineSum("Q", totals.duty), lineSum("R", totals.cha), lineSum("S", totals.freight), lineSum("T", totals.misc), lineSum("U", totals.totalCost),
  ]);

  const beCostedDuty = be.totals.bcd + be.totals.healthCess + be.totals.sws;
  if (Math.abs(totals.duty - beCostedDuty) > 1) issue(`Duty costed on the batches (${fmt(totals.duty)}) differs from BCD + health cess + SWS on the bill (${fmt(beCostedDuty)}).`);

  return {
    sheet: { name, header: false, rows },
    summary: {
      beNo: be.beNo,
      beDate: be.beDate,
      ...(inBondNo ? { inBond: inBondNo } : {}),
      share,
      lines: lines.map((row, index) => {
        const value = computed[index]!;
        const invoiceSerial = row.entry?.item.invoiceSerial ?? row.line.invoiceSerial;
        const itemSerial = row.entry?.item.itemSerial ?? row.line.itemSerial;
        return {
          ...(invoiceSerial !== undefined ? { invoiceSerial } : {}),
          ...(itemSerial !== undefined ? { itemSerial } : {}),
          batch: row.line.batch,
          ...(row.line.po ? { po: row.line.po } : {}),
          ...(row.line.itemCode ? { itemCode: row.line.itemCode } : {}),
          quantity: row.line.quantity,
          purchaseCost: money(value.purchase),
          assessableValue: money(value.assessable),
          duty: money(value.duty),
          cha: money(value.cha),
          freight: money(value.freight),
          misc: money(value.misc),
          totalCost: money(value.total),
          unitCost: row.line.quantity ? money(value.total / row.line.quantity) : 0,
        };
      }),
      totals: Object.fromEntries(Object.entries(totals).map(([field, value]) => [field, money(value)])) as Built["summary"]["totals"],
    },
    refs: {
      exAssessable: `${sheetRef(name)}!$F$${ROW.assessable}`,
      cha: `${sheetRef(name)}!$F$${ROW.cha}`,
      freight: `${sheetRef(name)}!$F$${ROW.freight}`,
      misc: `${sheetRef(name)}!$F$${ROW.misc}`,
      dutyTotal: `${sheetRef(name)}!$Q$${lineTotal}`,
      beDuty: be.summary.totalDuty ?? be.totals.totalDuty,
      beCostedDuty,
    },
  };
}

function checksSheet(built: Array<{ be: BillOfEntry; input: ExBondInput; built: Built }>, inBonds: InBond[], issues: Issue[], title: string) {
  const rows: XlsxCellInput[][] = [[title], ["Checks"], []];
  rows.push(["Ex-bond", "In-bond", "Total duty (bill)", "BCD + health cess + SWS (bill)", "Customs duty costed", "Duty ties", "Broker duty invoice", "Matches total duty", "Broker ex-bond fee", "Issues"]);
  for (const { be, input, built: sheet } of built) {
    const r = rows.length + 1;
    const ties = Math.abs(sheet.summary.totals.duty - sheet.refs.beCostedDuty) <= 1;
    const dutyMatches = input.dutyInvoiceAmount !== undefined && Math.abs(input.dutyInvoiceAmount - sheet.refs.beDuty) <= 1;
    rows.push([
      be.beNo, be.warehouse.wbeNo ?? null, sheet.refs.beDuty, sheet.refs.beCostedDuty,
      f(sheet.refs.dutyTotal, sheet.summary.totals.duty),
      f(`IF(ABS(E${r}-D${r})<=1,"OK","CHECK")`, ties ? "OK" : "CHECK"),
      input.dutyInvoiceAmount ?? null,
      input.dutyInvoiceAmount === undefined ? "MISSING" : f(`IF(ABS(G${r}-C${r})<=1,"OK","CHECK")`, dutyMatches ? "OK" : "CHECK"),
      input.chaFee || "MISSING",
      issues.filter((issue) => issue.exBond === be.beNo).length,
    ]);
  }
  rows.push([], ["In-bond", "Cost", "In-bond total", "Allocated before", "This workbook", "Remaining", "Status"]);
  const inBondSummaries: z.infer<typeof outputSchema>["inBonds"] = [];
  for (const inBond of inBonds) {
    const mine = built.filter((entry) => entry.be.warehouse.wbeNo === inBond.beNo);
    const before = inBond.allocatedBefore ?? {};
    const summary = { total: {} as Costs, allocatedBefore: {} as Costs, thisWorkbook: {} as Costs, remaining: {} as Costs };
    const heads: Array<[keyof Costs, string, (refs: Built["refs"]) => string, (entry: Built) => number]> = [
      ["assessableValue", "Assessable value", (refs) => refs.exAssessable, (entry) => entry.summary.share * inBond.assessableValue],
      ["cha", "Broker (in-bond)", (refs) => refs.cha, (entry) => entry.summary.share * inBond.cha],
      ["freight", "Freight", (refs) => refs.freight, (entry) => entry.summary.share * inBond.freight],
      ["misc", "Origin and destination charges", (refs) => refs.misc, (entry) => entry.summary.share * inBond.misc],
    ];
    for (const [field, label, ref, amount] of heads) {
      const r = rows.length + 1;
      const total = inBond[field];
      const earlier = before[field] ?? 0;
      const used = mine.reduce((sum, entry) => sum + amount(entry.built), 0);
      const remaining = total - earlier - used;
      summary.total[field] = money(total);
      summary.allocatedBefore[field] = money(earlier);
      summary.thisWorkbook[field] = money(used);
      summary.remaining[field] = money(remaining);
      if (remaining < -1) issues.push({ inBond: inBond.beNo, message: `${label}: ${fmt(earlier + used)} allocated, more than the in-bond's ${fmt(total)}.` });
      rows.push([
        inBond.beNo, label, total, earlier,
        mine.length ? f(mine.map((entry) => ref(entry.built.refs)).join("+"), used) : 0,
        f(`C${r}-D${r}-E${r}`, remaining),
        f(`IF(F${r}<-1,"OVER-ALLOCATED","OK")`, remaining < -1 ? "OVER-ALLOCATED" : "OK"),
      ]);
    }
    inBondSummaries.push({ beNo: inBond.beNo, ...summary });
  }
  return { rows, inBondSummaries };
}

export const landedCostRegisterTool = defineFinanceTool({
  name: "costing.ex_bond_register",
  title: "Build an ex-bond landed cost register",
  description: "Landed cost per batch for goods cleared from an Indian bonded warehouse. Input: the in-bond cost table (assessable value, broker, freight and origin/destination charges before GST per into-bond bill), and per ex-bond bill its bill of entry (from document.bill_of_entry, or the PDF path), the broker's ex-bond fee, the broker's duty invoice amount and the batch lines (invoice and item serial on the bill, batch, quantity). In-bond costs are shared by ex-bond ÷ in-bond assessable value and, with the fee, spread over batches by purchase cost; assessable value and duty (BCD, health cess, SWS; not IGST) come from the bill per item. Writes an .xlsx with one sheet per ex-bond in live formulas and a Checks sheet, and returns the per-batch costs and every issue found.",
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
    const title = input.title ?? "Landed cost register";
    const issues: Issue[] = [];
    const inBonds = new Map<string, InBond>();
    for (const inBond of input.inBonds) {
      if (inBonds.has(inBond.beNo)) throw new Error(`In-bond ${inBond.beNo} is listed twice in the cost table.`);
      inBonds.set(inBond.beNo, inBond);
    }
    const built: Array<{ be: BillOfEntry; input: ExBondInput; built: Built }> = [];
    const seen = new Set<string>();
    for (const exBond of input.exBonds) {
      let be = exBond.billOfEntry;
      if (!be) {
        const read = await billOfEntryReadTool.run({ path: exBond.billOfEntryPath! }) as { billOfEntry: BillOfEntry; warnings: string[] };
        be = read.billOfEntry;
        for (const warning of read.warnings) issues.push({ exBond: be.beNo, message: `Reading the bill: ${warning}` });
      }
      if (seen.has(be.beNo)) throw new Error(`Ex-bond ${be.beNo} is listed twice.`);
      seen.add(be.beNo);
      built.push({ be, input: exBond, built: buildExBond(exBond, be, be.warehouse.wbeNo ? inBonds.get(be.warehouse.wbeNo) : undefined, title, issues) });
    }
    const checks = checksSheet(built, input.inBonds, issues, title);
    const issueRows: XlsxCellInput[][] = [[], ["Issues"], ["Ex-bond", "In-bond", "Issue"], ...issues.map((issue) => [issue.exBond ?? null, issue.inBond ?? null, issue.message])];
    if (!issues.length) issueRows.push([null, null, "None"]);
    const workbook = await writeXlsxWorkbook([
      { name: "Checks", header: false, rows: [...checks.rows, ...issueRows] },
      ...built.map((entry) => entry.built.sheet),
    ]);
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const { createHash } = await import("node:crypto");
    await mkdir(dirname(input.path), { recursive: true });
    await writeFile(input.path, workbook.bytes);
    return {
      path: input.path,
      sha256: createHash("sha256").update(workbook.bytes).digest("hex"),
      bytes: workbook.bytes.byteLength,
      sheets: workbook.sheets,
      exBonds: built.map((entry) => entry.built.summary),
      inBonds: checks.inBondSummaries,
      issues,
    };
  },
});

export const landedCostOperations: FinanceTool[] = [landedCostRegisterTool];
