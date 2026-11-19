import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { readPdfLines, type PdfLine, type PdfPageLines, type PdfWord } from "./pdf-words";

/**
 * Reads an Indian customs Bill of Entry as printed by ICEGATE (the "assessed copy" PDF): the header, the duty summary,
 * the airway bill and warehouse references, every invoice with its items, and each item's assessable value and duty by
 * head (BCD, social welfare surcharge, IGST, health cess and the rest). Into-bond (W), ex-bond (X) and home consumption
 * (H) bills share the layout.
 *
 * The form prints labels and values in fixed columns, so values are taken by position under their column heading. Totals
 * are cross-checked (item duty and assessable value against the summary) and any mismatch is reported, never smoothed.
 */

const MAX_BYTES = 10 * 1024 * 1024;
/** A value may start this far left of its column heading (values are centred under some headings). */
const COLUMN_SLACK = 8;

type Column = { label: string; x: number };

const text = (line: PdfLine | undefined): string => (line ? line.words.map((word) => word.text).join(" ") : "");
const compact = (label: string): string => label.replace(/^\d+\.\s*/, "").replace(/\s+/g, " ").trim().toUpperCase();

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const cleaned = value.replace(/,/g, "");
  if (!/^-?\d*\.?\d+$/.test(cleaned)) return undefined;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : undefined;
}

/** Column headings on a line are the numbered labels ("1.BCD", "14.TOTAL DUTY", "1. BCD"); unnumbered words extend the label before them. */
function headings(line: PdfLine): Column[] {
  const columns: Column[] = [];
  for (const word of line.words) {
    if (/^\d+\./.test(word.text)) columns.push({ label: word.text, x: word.x0 });
    else if (columns.length) columns[columns.length - 1]!.label += ` ${word.text}`;
  }
  // A label printed twice on one line ("7.DATE" and "9.DATE") gets "#2" on its second use.
  const seen = new Map<string, number>();
  return columns.map((column) => {
    const label = compact(column.label);
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return { label: count === 1 ? label : `${label}#${count}`, x: column.x };
  });
}

/** The words of a value line by column heading. */
function underHeadings(columns: Column[], words: PdfWord[]): Map<string, string> {
  const values = new Map<string, string>();
  for (const word of words) {
    let owner: Column | undefined;
    for (const column of columns) if (column.x <= word.x0 + COLUMN_SLACK) owner = column;
    if (!owner) continue;
    values.set(owner.label, values.has(owner.label) ? `${values.get(owner.label)} ${word.text}` : word.text);
  }
  return values;
}

function findLine(lines: PdfLine[], pattern: RegExp, from = 0): number {
  for (let index = from; index < lines.length; index += 1) if (pattern.test(text(lines[index]))) return index;
  return -1;
}

const pick = (values: Map<string, string>, ...labels: string[]): string | undefined => {
  for (const label of labels) {
    const value = values.get(label);
    if (value !== undefined) return value;
  }
  for (const [key, value] of values) if (labels.some((label) => key.startsWith(label))) return value;
  return undefined;
};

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
type Invoice = z.infer<typeof invoiceSchema>;
type DutyItem = z.infer<typeof dutyItemSchema>;

const round2 = (value: number) => Math.round(value * 100) / 100;

function kindOf(type: string): BillOfEntry["kind"] {
  if (type === "W") return "warehousing";
  if (type === "X") return "ex-bond";
  if (type === "H") return "home consumption";
  return "other";
}

function readHeader(page: PdfPageLines): { beNo?: string; beDate?: string; beType?: string; portCode?: string; iec?: string; gstin?: string; cb?: string; counts: number[]; packages?: number; grossWeightKg?: number } {
  const lines = page.lines;
  const top = findLine(lines, /Port Code\b.*BE No\b.*BE Date\b.*BE Type/);
  const out: ReturnType<typeof readHeader> = { counts: [] };
  if (top >= 0) {
    const values = lines[top + 1]?.words.map((word) => word.text) ?? [];
    out.portCode = values[0];
    out.beNo = values.find((value) => /^\d{6,8}$/.test(value));
    out.beDate = values.find((value) => /^\d{2}\/\d{2}\/\d{4}$/.test(value));
    const last = values[values.length - 1];
    out.beType = last && /^[A-Z]$/.test(last) ? last : undefined;
  }
  /** The words printed after a label on the same line. */
  const after = (...label: string[]): string[] => {
    for (const line of lines) {
      const words = line.words.map((word) => word.text);
      for (let at = 0; at + label.length <= words.length; at += 1) {
        if (label.every((part, offset) => words[at + offset] === part)) return words.slice(at + label.length);
      }
    }
    return [];
  };
  out.iec = after("IEC/Br")[0];
  out.gstin = after("GSTIN/TYPE")[0];
  out.cb = after("CB", "CODE")[0];
  out.counts = after("Nos").map(toNumber).filter((value): value is number => value !== undefined);
  const pkg = after("PKG");
  out.packages = toNumber(pkg[0]);
  out.grossWeightKg = toNumber(pkg.find((value, index) => index > 0 && toNumber(value) !== undefined));
  return out;
}

function readSummary(page: PdfPageLines, be: BillOfEntry, warnings: string[]): void {
  const lines = page.lines;
  const duty = findLine(lines, /\b1\.BCD\b.*TOT\.ASS/);
  if (duty >= 0) {
    const values = underHeadings(headings(lines[duty]!), lines[duty + 1]?.words ?? []);
    be.summary.bcd = toNumber(pick(values, "BCD"));
    be.summary.sws = toNumber(pick(values, "SWS"));
    be.summary.igst = toNumber(pick(values, "IGST"));
    be.summary.totalAssessableValue = toNumber(pick(values, "TOT.ASS VAL", "TOT.ASS"));
  } else warnings.push("The duty summary (1.BCD ... 18.TOT.ASS VAL) was not found on page 1.");
  const total = findLine(lines, /\b9\.SG\b.*TOTAL DUTY/);
  if (total >= 0) {
    const values = underHeadings(headings(lines[total]!), lines[total + 1]?.words ?? []);
    be.summary.healthCess = toNumber(pick(values, "HEALTH"));
    be.summary.totalDuty = toNumber(pick(values, "TOTAL DUTY"));
    be.summary.interest = toNumber(pick(values, "INT"));
    be.summary.penalty = toNumber(pick(values, "PNLTY"));
    be.summary.fine = toNumber(pick(values, "FINE"));
    be.summary.totalAmount = toNumber(pick(values, "TOT. AMOUNT", "TOT."));
  }
  const igm = findLine(lines, /\b1\.IGM NO\b/);
  if (igm >= 0) {
    const values = underHeadings(headings(lines[igm]!), lines[igm + 1]?.words ?? []);
    const keep = (value: string | undefined) => (value && value !== "0" ? value : undefined);
    be.airwayBill = {
      igmNo: keep(pick(values, "IGM NO")),
      igmDate: keep(pick(values, "IGM DATE")),
      inwardDate: keep(pick(values, "INW DATE")),
      mawbNo: keep(pick(values, "MAWB NO")),
      mawbDate: keep(values.get("DATE")),
      hawbNo: keep(pick(values, "HAWB NO")),
      hawbDate: keep(values.get("DATE#2")),
    };
  }
  const bond = findLine(lines, /\b1\.BOND NO\./);
  if (bond >= 0) {
    const columns = headings(lines[bond]!);
    const split = columns.find((column) => column.label === "SR NO")?.x ?? Number.POSITIVE_INFINITY;
    const bondColumns = columns.filter((column) => column.x < split);
    const challanColumns = columns.filter((column) => column.x >= split);
    for (let index = bond + 1; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (/^\d+\./.test(line.words[0]?.text ?? "") || /\bWBE NO\b/.test(text(line))) break;
      const left = underHeadings(bondColumns, line.words.filter((word) => word.x0 < split - 15));
      if (index === bond + 1 && left.size) {
        be.bond = { bondNo: pick(left, "BOND NO."), port: pick(left, "PORT"), bondCode: pick(left, "BOND CD"), debitAmount: toNumber(pick(left, "DEBT AMT")) };
      }
      const right = underHeadings(challanColumns, line.words.filter((word) => word.x0 >= split - 15));
      const serial = toNumber(pick(right, "SR NO"));
      const challanNo = pick(right, "CHALLAN NO");
      if (serial !== undefined && challanNo) be.challans.push({ serial, challanNo, paidOn: pick(right, "PAID ON"), amount: toNumber(pick(right, "AMOUNT(RS.)", "AMOUNT")) });
    }
  }
  const wbe = findLine(lines, /\b1\.WBE NO\./);
  if (wbe >= 0) {
    const columns = headings(lines[wbe]!);
    const split = columns.find((column) => column.label === "S.NO")?.x ?? Number.POSITIVE_INFINITY;
    const end = findLine(lines, /\b1\.SNO\b.*LCL/, wbe + 1);
    for (let index = wbe + 1; index < (end < 0 ? lines.length : end); index += 1) {
      const line = lines[index]!;
      if (index === wbe + 1) {
        const left = underHeadings(columns.filter((column) => column.x < split), line.words.filter((word) => word.x0 < split - 15));
        be.warehouse = { wbeNo: pick(left, "WBE NO."), wbeDate: pick(left, "DATE"), wbeSite: pick(left, "WBE SITE"), warehouseCode: pick(left, "WH CODE") };
      }
      const right = underHeadings(columns.filter((column) => column.x >= split), line.words.filter((word) => word.x0 >= split - 15));
      const serial = toNumber(pick(right, "S.NO"));
      const invoiceNo = pick(right, "INVOICE NO");
      if (serial !== undefined && invoiceNo) be.invoiceList.push({ serial, invoiceNo, amount: toNumber(pick(right, "INV. AMT")), currency: pick(right, "CUR") });
    }
  }
  for (const line of lines) {
    for (const word of line.words) {
      const rate = /^([A-Z]{3})=([\d.]+)INR$/.exec(word.text);
      if (rate) be.exchangeRates.push({ currency: rate[1]!, inr: Number(rate[2]) });
    }
  }
}

function readInvoicePage(page: PdfPageLines, invoices: Map<number, Invoice>, warnings: string[]): void {
  const lines = page.lines;
  const title = findLine(lines, /PART - II - INVOICE/);
  const serialFromTitle = toNumber(/\(Invoice (\d+) \d+ ?\)/.exec(text(lines[title]))?.[1]);
  const head = findLine(lines, /\b1\.S\.NO\b.*\b2\.INVOICE NO/);
  let invoice: Invoice | undefined;
  if (head >= 0) {
    const columns = headings(lines[head]!);
    const first = underHeadings(columns, lines[head + 1]?.words ?? []);
    const second = underHeadings(columns, lines[head + 2]?.words ?? []);
    const serial = toNumber(pick(first, "S.NO")) ?? serialFromTitle;
    const invoiceNo = pick(first, "INVOICE NO. & DT.", "INVOICE NO");
    if (serial !== undefined && invoiceNo) {
      invoice = invoices.get(serial);
      if (!invoice) {
        const date = pick(second, "INVOICE NO. & DT.", "INVOICE NO");
        const po = [pick(first, "PURCHASE ORDER NO & DT", "PURCHASE"), pick(second, "PURCHASE ORDER NO & DT", "PURCHASE")].filter(Boolean).join(" ");
        invoice = { serial, invoiceNo, invoiceDate: date, ...(po ? { purchaseOrder: po } : {}), items: [] };
        invoices.set(serial, invoice);
      }
    }
  }
  if (!invoice) {
    warnings.push(`Page ${page.page}: an invoice page without an invoice number was skipped.`);
    return;
  }
  const valuation = findLine(lines, /\b1\.INV VALUE\b/);
  if (valuation >= 0) {
    const values = underHeadings(headings(lines[valuation]!), lines[valuation + 1]?.words ?? []);
    invoice.invoiceValue ??= toNumber(pick(values, "INV VALUE"));
    invoice.freight ??= toNumber(pick(values, "FREIGHT"));
    invoice.insurance ??= pick(values, "INSURANCE");
  }
  const currency = findLine(lines, /^14\.Cur\b/);
  if (currency >= 0) invoice.currency ??= lines[currency]!.words[1]?.text;
  const terms = findLine(lines, /^15\.Term\b/);
  if (terms >= 0) invoice.terms ??= lines[terms]!.words[1]?.text;
  const misc = findLine(lines, /\b13\.MISC CHARGE\b.*\b14\.ASS/);
  if (misc >= 0) {
    const values = underHeadings(headings(lines[misc]!), lines[misc + 1]?.words ?? []);
    invoice.miscCharge ??= toNumber(pick(values, "MISC CHARGE"));
    invoice.assessableValue ??= toNumber(pick(values, "ASS. VALUE"));
  }
  const itemHead = findLine(lines, /\b1\.S NO\.\s.*\b2\.CTH\b/);
  if (itemHead < 0) return;
  const columns = headings(lines[itemHead]!);
  const cthX = columns.find((column) => column.label === "CTH")?.x ?? 0;
  const priceX = columns.find((column) => column.label.startsWith("UNIT PRICE"))?.x ?? Number.POSITIVE_INFINITY;
  let item: Invoice["items"][number] | undefined;
  for (let index = itemHead + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/GLOSSARY|PART - /.test(text(line))) break;
    const [first, second] = line.words;
    const startsItem = first && second && first.x0 < cthX - 5 && /^\d+$/.test(first.text) && /^\d{8}$/.test(second.text);
    const descriptionWords = line.words.filter((word) => word.x0 >= (startsItem ? second!.x1 : cthX) && word.x0 < priceX - COLUMN_SLACK);
    if (startsItem) {
      const values = underHeadings(columns, line.words.filter((word) => word.x0 >= priceX - COLUMN_SLACK));
      item = {
        serial: Number(first.text),
        cth: second.text,
        description: descriptionWords.map((word) => word.text).join(" "),
        unitPrice: toNumber(pick(values, "UNIT PRICE")),
        quantity: toNumber(pick(values, "QUANTITY")),
        unit: pick(values, "UQC"),
        amount: toNumber(pick(values, "AMOUNT")),
      };
      invoice.items.push(item);
    } else if (item && descriptionWords.length === line.words.length) {
      item.description = `${item.description} ${descriptionWords.map((word) => word.text).join(" ")}`.trim();
    }
  }
}

const DUTY_ROWS: Array<[RegExp, "notification" | "notificationSerial" | "rate" | "amount" | "dutyForgone"]> = [
  [/^Notn No\.?$/, "notification"],
  [/^Notn SNo\.?$/, "notificationSerial"],
  [/^Rate$/, "rate"],
  [/^Amount$/, "amount"],
  [/^Duty Fg$/, "dutyForgone"],
];

function readDutyGrid(lines: PdfLine[], start: number, end: number): Array<z.infer<typeof dutyHeadSchema>> {
  const columns = headings(lines[start]!);
  if (!columns.length) return [];
  const firstX = columns[0]!.x - 15;
  // Heads come out in the order they are printed.
  const heads = new Map<string, z.infer<typeof dutyHeadSchema>>(columns.map((column) => [column.label, { head: column.label }]));
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index]!;
    if (/^DUTY\b/.test(text(line))) break;
    const label = line.words.filter((word) => word.x0 < firstX).map((word) => word.text).join(" ");
    const row = DUTY_ROWS.find(([pattern]) => pattern.test(label))?.[1];
    if (!row) continue;
    for (const [head, value] of underHeadings(columns, line.words.filter((word) => word.x0 >= firstX))) {
      const entry = heads.get(head)!;
      if (row === "notification" || row === "notificationSerial") entry[row] = value;
      else entry[row] = toNumber(value);
    }
  }
  return [...heads.values()].filter((entry) => entry.notification || entry.rate || entry.amount || entry.dutyForgone);
}

function readDutyPage(page: PdfPageLines, items: DutyItem[], warnings: string[]): void {
  const lines = page.lines;
  const starts: number[] = [];
  for (let index = 0; index < lines.length; index += 1) if (/^1\.INVSNO\b/.test(text(lines[index]))) starts.push(index);
  starts.forEach((start, position) => {
    const end = starts[position + 1] ?? lines.length;
    const columns = headings(lines[start]!);
    const descriptionX = columns.find((column) => column.label === "CETH")?.x ?? 0;
    const flagsX = columns.find((column) => column.label === "FS")?.x ?? Number.POSITIVE_INFINITY;
    const first = lines[start + 1];
    const words = first?.words ?? [];
    const invoiceSerial = toNumber(words[0]?.text);
    const itemSerial = toNumber(words[1]?.text);
    if (invoiceSerial === undefined || itemSerial === undefined) {
      warnings.push(`Page ${page.page}: a duty block without invoice and item serial numbers was skipped.`);
      return;
    }
    const cth = /^\d{8}$/.test(words[2]?.text ?? "") ? words[2]!.text : undefined;
    // The excise heading ("NOEXCISE") sits under its column; the description starts to its right.
    const ceth = words[3];
    const descriptionFrom = ceth && ceth.x0 >= descriptionX - COLUMN_SLACK && ceth.x0 < descriptionX + 25 ? ceth.x1 : descriptionX;
    const description: string[] = words.filter((word) => word.x0 > descriptionFrom && word.x0 < flagsX - COLUMN_SLACK).map((word) => word.text);
    const upi = findLine(lines, /^11\.UPI\b/, start + 1);
    for (let index = start + 2; index < (upi < 0 || upi > end ? end : upi); index += 1) {
      description.push(...lines[index]!.words.filter((word) => word.x0 > descriptionFrom && word.x0 < flagsX - COLUMN_SLACK).map((word) => word.text));
    }
    const item: DutyItem = { invoiceSerial, itemSerial, ...(cth ? { cth } : {}), description: description.join(" "), duties: [], bcd: 0, sws: 0, igst: 0, healthCess: 0 };
    if (upi >= 0 && upi < end) {
      const values = underHeadings(headings(lines[upi]!), lines[upi + 1]?.words ?? []);
      item.unitPrice = toNumber(pick(values, "UPI"));
      item.quantity = toNumber(pick(values, "C.QTY"));
      item.unit = pick(values, "C.UQC");
    }
    const assess = findLine(lines, /\b29\.ASSESS VALUE\b/, start + 1);
    if (assess >= 0 && assess < end) {
      const values = underHeadings(headings(lines[assess]!), lines[assess + 1]?.words ?? []);
      item.assessableValue = toNumber(pick(values, "ASSESS VALUE"));
      item.totalDuty = toNumber(pick(values, "TOTAL DUTY"));
    }
    for (let index = start + 1; index < end; index += 1) {
      if (/^DUTY\s+\d+\./.test(text(lines[index]))) item.duties.push(...readDutyGrid(lines, index, end));
    }
    const amount = (head: string) => round2(item.duties.filter((duty) => duty.head === head).reduce((sum, duty) => sum + (duty.amount ?? 0), 0));
    item.bcd = amount("BCD");
    item.sws = amount("SWS");
    item.igst = amount("IGST");
    item.healthCess = amount("CHCESS");
    if (item.assessableValue === undefined) warnings.push(`Page ${page.page}: no assessable value was read for invoice ${invoiceSerial} item ${itemSerial}.`);
    if (item.totalDuty !== undefined) {
      const heads = round2(item.duties.reduce((sum, duty) => sum + (duty.amount ?? 0), 0));
      if (Math.abs(heads - item.totalDuty) > 0.5) warnings.push(`Invoice ${invoiceSerial} item ${itemSerial}: the duty heads add up to ${heads}, but the item's total duty is ${item.totalDuty}.`);
    }
    items.push(item);
  });
}

/** Parse the positioned lines of an ICEGATE bill of entry. Throws when the pages are not one. */
export function parseBillOfEntry(pages: PdfPageLines[]): { billOfEntry: BillOfEntry; warnings: string[] } {
  const warnings: string[] = [];
  const blank = pages.filter((page) => page.lines.length === 0).map((page) => page.page);
  if (blank.length) warnings.push(`Page${blank.length === 1 ? "" : "s"} ${blank.join(", ")} ${blank.length === 1 ? "has" : "have"} no text layer and ${blank.length === 1 ? "was" : "were"} not read.`);
  const headers = pages.filter((page) => page.lines.length).map((page) => ({ page: page.page, ...readHeader(page) }));
  const first = headers.find((header) => header.beNo && header.beDate);
  if (!first || !pages.some((page) => page.lines.some((line) => /BILL OF ENTRY/.test(text(line))))) {
    throw new Error("This is not an ICEGATE bill of entry: no page carries the \"Port Code / BE No / BE Date / BE Type\" header.");
  }
  const others = headers.filter((header) => header.beNo && header.beNo !== first.beNo);
  if (others.length) throw new Error(`The file holds more than one bill of entry (${[first.beNo, ...new Set(others.map((header) => header.beNo))].join(", ")}). Split it and read each one.`);
  const beType = first.beType ?? "";
  const be: BillOfEntry = {
    beNo: first.beNo!,
    beDate: first.beDate!,
    beType,
    kind: kindOf(beType),
    ...(first.portCode ? { portCode: first.portCode } : {}),
    ...(first.iec ? { iec: first.iec } : {}),
    ...(first.gstin ? { gstin: first.gstin } : {}),
    ...(first.cb ? { customsBrokerCode: first.cb } : {}),
    counts: { invoices: first.counts[0], items: first.counts[1], containers: first.counts[2] },
    ...(first.packages !== undefined ? { packages: first.packages } : {}),
    ...(first.grossWeightKg !== undefined ? { grossWeightKg: first.grossWeightKg } : {}),
    summary: {},
    airwayBill: {},
    warehouse: {},
    challans: [],
    exchangeRates: [],
    invoiceList: [],
    invoices: [],
    items: [],
    totals: { assessableValue: 0, totalDuty: 0, bcd: 0, sws: 0, igst: 0, healthCess: 0 },
  };
  const invoices = new Map<number, Invoice>();
  for (const page of pages) {
    if (findLine(page.lines, /PART - I - BILL OF ENTRY SUMMARY/) >= 0) readSummary(page, be, warnings);
    else if (findLine(page.lines, /PART - II - INVOICE/) >= 0) readInvoicePage(page, invoices, warnings);
    else if (findLine(page.lines, /PART - III - DUTIES/) >= 0) readDutyPage(page, be.items, warnings);
  }
  be.invoices = [...invoices.values()].sort((a, b) => a.serial - b.serial);
  const sum = (pickValue: (item: DutyItem) => number | undefined) => round2(be.items.reduce((total, item) => total + (pickValue(item) ?? 0), 0));
  be.totals = {
    assessableValue: sum((item) => item.assessableValue),
    totalDuty: sum((item) => item.totalDuty),
    bcd: sum((item) => item.bcd),
    sws: sum((item) => item.sws),
    igst: sum((item) => item.igst),
    healthCess: sum((item) => item.healthCess),
  };

  // Cross-checks: the printed summary rounds to the rupee.
  const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;
  if (be.counts.items !== undefined && be.items.length !== be.counts.items) warnings.push(`The header says ${be.counts.items} items, but ${be.items.length} duty blocks were read.`);
  if (be.counts.invoices !== undefined && be.invoices.length !== be.counts.invoices) warnings.push(`The header says ${be.counts.invoices} invoices, but ${be.invoices.length} were read.`);
  const slack = Math.max(1, be.items.length);
  if (be.summary.totalAssessableValue !== undefined && !near(be.totals.assessableValue, be.summary.totalAssessableValue, slack)) {
    warnings.push(`The items' assessable values add up to ${be.totals.assessableValue}, but the summary shows ${be.summary.totalAssessableValue}.`);
  }
  if (be.summary.totalDuty !== undefined && !near(be.totals.totalDuty, be.summary.totalDuty, slack)) {
    warnings.push(`The items' duty adds up to ${be.totals.totalDuty}, but the summary shows ${be.summary.totalDuty}.`);
  }
  if (be.summary.bcd !== undefined && !near(be.totals.bcd, be.summary.bcd, slack)) warnings.push(`The items' BCD adds up to ${be.totals.bcd}, but the summary shows ${be.summary.bcd}.`);
  for (const item of be.items) {
    const invoice = invoices.get(item.invoiceSerial);
    const line = invoice?.items.find((candidate) => candidate.serial === item.itemSerial);
    if (!invoice) warnings.push(`Duty for invoice ${item.invoiceSerial} item ${item.itemSerial} has no matching invoice in part II.`);
    else if (!line) warnings.push(`Duty for invoice ${item.invoiceSerial} item ${item.itemSerial} has no matching item on invoice ${invoice.invoiceNo}.`);
    else if (line.quantity !== undefined && item.quantity !== undefined && line.quantity !== item.quantity) {
      warnings.push(`Invoice ${item.invoiceSerial} item ${item.itemSerial}: part II shows quantity ${line.quantity}, part III ${item.quantity}.`);
    }
  }
  for (const listed of be.invoiceList) {
    const invoice = invoices.get(listed.serial);
    if (invoice && invoice.invoiceNo !== listed.invoiceNo) warnings.push(`Invoice ${listed.serial} is ${listed.invoiceNo} on page 1 but ${invoice.invoiceNo} in part II.`);
  }
  return { billOfEntry: be, warnings };
}

export const billOfEntryReadTool = defineFinanceTool({
  name: "document.bill_of_entry",
  title: "Read a customs bill of entry",
  description: "Read an Indian customs bill of entry PDF printed from ICEGATE (into-bond W, ex-bond X or home consumption H): BE number, date and type, airway bill and IGM, the warehousing BE an ex-bond clears from, challans, exchange rates, every invoice and item, and per item the assessable value and duty by head (BCD, SWS, IGST, health cess). Values are read by position on the form; totals are checked against the printed summary and any mismatch is returned as a warning. Scanned copies are not read.",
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
