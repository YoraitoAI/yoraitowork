import { z } from "zod";

import { writeXlsxWorkbook, type XlsxCellInput, type XlsxNumberFormat } from "@openwork/workbook";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

/**
 * Cost allocation as data. A request names the cost heads, the shared sources documents draw on, each document's
 * lines, the per-group amounts and pooled costs to spread over them, the basis to spread by and the checks to run.
 * The operation knows nothing about any industry or country: an import landed-cost register, a freight
 * re-charge or an overhead spread are different requests to the same code.
 *
 * - **Lines** carry a quantity, an optional unit price (purchase value = quantity × unit price) and any display fields.
 * - **Group heads** (for example duty per item on a customs entry) are spread over the lines of their group.
 * - **Pool heads** (for example freight for a whole shipment) are spread over all the lines of the document. A pool is
 *   the sum of its parts: fixed amounts, or a share of a **source** (a cost several documents draw on, such as the
 *   charges of a bonded-warehouse entry). A document's share of a source is `amount ÷ source total` of one source head.
 * - **Sum heads** add other heads (customs duty = BCD + cess). A head is "costed" when it goes into the total cost.
 *   A document can cost a head differently from the rest (`costed` on the document): a tax that is normally recovered
 *   as input credit is costed on the documents where it is not (samples, exempt supplies).
 * - **Rate heads** are a rate times another head on the same line (BCD = 7.5% of the line's assessable value). The rate
 *   is one number, or a numeric line field when it differs by item (a product master's duty rates).
 * - The basis is the purchase value, the quantity, or any numeric line field (weight, volume). A document can use its
 *   own (`basis` on the document): free goods, such as samples at a unit price of 0, are spread by quantity.
 *
 * The workbook has one sheet per document in live formulas (every formula carries its computed value) and a Checks
 * sheet: the request's checks, each source's total, what earlier periods and this workbook took, and what remains;
 * then the cost carried forward across all sources (at the start, taken by this workbook, carried forward), which is
 * what stays in an account such as prepaid and what moves out of it this period (`carriedForwardIn` names it); then each
 * document's total cost as the sum of its parts (purchase value and every costed head), tied to the document's sheet.
 * Those parts are the amounts a purchase entry carries, and their sum is the value of the goods.
 *
 * A check compares a figure (a number, or the document's total of one or more heads) with the figure it should equal,
 * such as the broker's duty invoice. A difference whose cause is known (a penalty on that invoice that is not product
 * cost) is named on the check (`explained`); the check passes when the figure plus the named differences meets it.
 */

const value = z.union([z.string(), z.number(), z.null()]);
const headSchema = z.object({
  id: z.string().min(1).regex(/^[A-Za-z][A-Za-z0-9_]*$/),
  label: z.string().min(1),
  from: z.enum(["group", "pool", "sum", "rate"]),
  /** For a sum head: the heads it adds. For a rate head: the one head the rate applies to. */
  of: z.array(z.string()).optional(),
  /** For a rate head: one rate for every line (0.075 for 7.5%), or the line field that holds each line's rate. */
  rate: z.union([z.number(), z.object({ field: z.string().min(1) })]).optional(),
  /** Part of the total cost (default true). A head that is only shown, or only summed, is not costed. */
  costed: z.boolean().optional(),
  /** Shown on the line table (default true). A head shown only per group (a tax, say) sets false; it cannot be costed. */
  inLines: z.boolean().optional(),
});
const columnSchema = z.object({ field: z.string().min(1), label: z.string().min(1) });
const partSchema = z.union([
  z.object({ label: z.string().min(1), amount: z.number() }),
  z.object({ label: z.string().min(1), source: z.string().min(1), head: z.string().min(1) }),
]);
const checkSchema = z.object({
  label: z.string().min(1),
  /** A number, or the document's total of a head or of several heads. Missing means the figure to check against was not supplied. */
  actual: z.union([z.number(), z.object({ sum: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]) })]).optional(),
  expected: z.number().optional(),
  tolerance: z.number().nonnegative().optional(),
  /**
   * Differences whose cause is known, each with its amount, added to the actual figure before comparing: a penalty on
   * the duty invoice that is not product cost, say. Shown on the Checks sheet so the difference is never silent.
   */
  explained: z.array(z.object({ label: z.string().min(1), amount: z.number() })).optional(),
});
const documentSchema = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  /** Free rows shown above the allocation (document numbers and dates). */
  info: z.array(z.array(value)).optional(),
  shares: z.array(z.object({ source: z.string().min(1), of: z.string().min(1), amount: z.number().nonnegative() })).optional(),
  pools: z.array(z.object({ head: z.string().min(1), parts: z.array(partSchema) })).optional(),
  groups: z.array(z.object({
    key: z.string().min(1),
    label: z.string().optional(),
    /** The quantity the lines of this group should add up to. */
    quantity: z.number().optional(),
    fields: z.record(z.string(), value).optional(),
    amounts: z.record(z.string(), z.number()),
  })).optional(),
  lines: z.array(z.object({
    group: z.string().optional(),
    quantity: z.number(),
    unitPrice: z.number().optional(),
    fields: z.record(z.string(), value).optional(),
  })).min(1),
  checks: z.array(checkSchema).optional(),
  /**
   * Heads this document costs differently from the request, head id -> costed. For example a tax normally recovered
   * as input credit, costed on a sample bill where it is not. A head costed here is shown on this document's lines.
   */
  costed: z.record(z.string(), z.boolean()).optional(),
  /**
   * The basis for this document when it differs from the request's. Goods received free (samples at a unit price of 0)
   * have no purchase value to spread by, so their costs are spread by quantity instead.
   */
  basis: z.union([z.literal("value"), z.literal("quantity"), z.object({ field: z.string().min(1) })]).optional(),
});

export const allocationRequestSchema = z.object({
  path: z.string().min(1).regex(/\.xlsx$/i, "The allocation is written as an .xlsx file."),
  title: z.string().optional(),
  basis: z.union([z.literal("value"), z.literal("quantity"), z.object({ field: z.string().min(1) })]).optional(),
  heads: z.array(headSchema).min(1),
  columns: z.object({
    line: z.array(columnSchema).optional(),
    group: z.array(columnSchema).optional(),
    /** Heads to show per unit as well (each head's line amount ÷ quantity), after the total cost per unit. */
    perUnit: z.array(z.string().min(1)).optional(),
  }).optional(),
  sources: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    amounts: z.record(z.string(), z.number()),
    allocatedBefore: z.record(z.string(), z.number()).optional(),
  })).optional(),
  documents: z.array(documentSchema).min(1),
  /** Where cost not yet allocated is held until it is (for example "Prepaid expenses"); names the carried-forward block. */
  carriedForwardIn: z.string().min(1).optional(),
});
export type AllocationRequest = z.infer<typeof allocationRequestSchema>;
type Doc = z.infer<typeof documentSchema>;
type Head = z.infer<typeof headSchema>;
type Issue = { document?: string; source?: string; message: string };

const numberMap = z.record(z.string(), z.number());
export const allocationResultSchema = z.object({
  path: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().nonnegative(),
  sheets: z.array(z.object({ name: z.string(), rows: z.number().int().nonnegative(), columns: z.number().int().nonnegative() })),
  documents: z.array(z.object({
    name: z.string(),
    shares: z.record(z.string(), z.number()),
    pools: numberMap,
    /** Each pool's parts with their amounts: a fixed amount, or a share of a source (source and head). */
    poolParts: z.record(z.string(), z.array(z.object({ label: z.string(), amount: z.number(), source: z.string().optional(), head: z.string().optional() }))).optional(),
    lines: z.array(z.object({
      group: z.string().optional(),
      fields: z.record(z.string(), value),
      quantity: z.number(),
      purchaseValue: z.number(),
      basis: z.number(),
      amounts: numberMap,
      totalCost: z.number(),
      unitCost: z.number(),
    })),
    totals: z.object({ quantity: z.number(), purchaseValue: z.number(), amounts: numberMap, totalCost: z.number() }),
  })),
  sources: z.array(z.object({
    id: z.string(),
    heads: z.record(z.string(), z.object({ total: z.number(), allocatedBefore: z.number(), thisWorkbook: z.number(), remaining: z.number() })),
  })),
  checks: z.array(z.object({ document: z.string(), label: z.string(), actual: z.number().optional(), expected: z.number().optional(), explained: z.number().optional(), status: z.enum(["OK", "CHECK", "MISSING"]) })),
  issues: z.array(z.object({ document: z.string().optional(), source: z.string().optional(), message: z.string() })),
  /**
   * The source cost documents take as cost (pool parts), across all sources: not yet allocated at the start, taken by
   * this workbook (what moves out of the holding account this period) and carried forward (what stays in it).
   */
  /**
   * Each document's total cost as the sum of its parts: the purchase value and every head it costs. These are the
   * amounts its purchase entry carries; status says whether the parts add up to the document sheet's total cost.
   */
  costBuildUp: z.array(z.object({
    document: z.string(),
    purchaseValue: z.number(),
    heads: numberMap,
    totalCost: z.number(),
    status: z.enum(["OK", "CHECK"]),
  })).optional(),
  carriedForward: z.object({
    heldIn: z.string().optional(),
    heads: z.record(z.string(), z.object({ opening: z.number(), thisWorkbook: z.number(), closing: z.number() })),
    total: z.object({ opening: z.number(), thisWorkbook: z.number(), closing: z.number() }),
  }).optional(),
});
export type AllocationResult = z.infer<typeof allocationResultSchema>;

// ---------------------------------------------------------------------------------------------------------------

const f = (formula: string, cached: number | string | boolean): XlsxCellInput => ({ formula, value: cached });
const sheetRef = (name: string) => `'${name.replace(/'/g, "''")}'`;
const money = (amount: number) => Math.round(amount * 100) / 100;
const fmt = (amount: number) => money(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Display formats: amounts with thousands separators and two decimals, shares as percentages. Quantities keep Excel's default, since they may be fractional. */
const AMOUNT = "#,##0.00";
const SHARE = "0.0000%";
const RATE = "0.00%";
const letters = (index: number): string => { let s = ""; let n = index + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

type Built = {
  sheet: { name: string; header: false; rows: XlsxCellInput[][]; formats: XlsxNumberFormat[] };
  result: AllocationResult["documents"][number];
  /** Cells the Checks sheet points at: per source and head, the cells this document takes from it. */
  sourceCells: Array<{ source: string; head: string; cell: string; amount: number }>;
  headTotalCell: Map<string, { cell: string; amount: number }>;
  /** The line table's purchase value and total cost totals. */
  purchaseTotalCell: { cell: string; amount: number };
  totalCostCell: { cell: string; amount: number };
};

/** Why a document name cannot be an Excel sheet name as written, or null. The workbook writer would otherwise change it, and the Checks formulas would point at a sheet that does not exist. */
function sheetNameProblem(name: string): string | null {
  if (!name.trim()) return "it is empty";
  if (name.length > 31) return `it is ${name.length} characters and a sheet name holds 31`;
  const forbidden = /[\u0000-\u001f\u007f\[\]:*?\/\\]/.exec(name);
  if (forbidden) return `it contains "${forbidden[0]}", which a sheet name cannot`;
  if (/^'|'$/.test(name)) return "it starts or ends with an apostrophe";
  if (name !== name.replace(/\s+/g, " ").trim()) return "it has leading, trailing or repeated spaces";
  if (/^(history|checks)$/i.test(name)) return `"${name}" is a name the workbook reserves`;
  return null;
}

/** Whether a head goes into a document's total cost: the document's own setting, else the request's. */
function isCosted(head: Head, doc: Doc): boolean {
  return doc.costed?.[head.id] ?? head.costed !== false;
}

function validate(request: AllocationRequest): void {
  const ids = new Set<string>();
  for (const head of request.heads) {
    if (ids.has(head.id)) throw new Error(`Head ${head.id} is listed twice.`);
    ids.add(head.id);
    if (head.from === "sum" && !(head.of ?? []).length) throw new Error(`Sum head ${head.id} needs "of".`);
    if (head.inLines === false && head.costed !== false) throw new Error(`Head ${head.id} is not shown on the lines, so it cannot be costed; set costed: false.`);
  }
  for (const head of request.heads) {
    if (head.from !== "rate") for (const part of head.of ?? []) if (!ids.has(part)) throw new Error(`Sum head ${head.id} adds unknown head ${part}.`);
    if (head.from === "rate") {
      if ((head.of ?? []).length !== 1) throw new Error(`Rate head ${head.id} needs "of": the one head its rate applies to.`);
      if (!ids.has(head.of![0]!)) throw new Error(`Rate head ${head.id} applies to unknown head ${head.of![0]}.`);
      if (head.rate === undefined) throw new Error(`Rate head ${head.id} needs "rate": a number, or { field } for a rate per line.`);
    } else if (head.rate !== undefined) throw new Error(`Head ${head.id} has a rate but is not a rate head.`);
  }
  // A head worked out from itself (directly or through other heads) has no value.
  const byId = new Map(request.heads.map((head) => [head.id, head]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string, path: string[]) => {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new Error(`Heads ${[...path, id].join(" -> ")} depend on each other in a circle.`);
    visiting.add(id);
    const head = byId.get(id)!;
    if (head.from === "sum" || head.from === "rate") for (const part of head.of ?? []) visit(part, [...path, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const head of request.heads) visit(head.id, []);
  for (const id of request.columns?.perUnit ?? []) {
    const head = byId.get(id);
    if (!head) throw new Error(`columns.perUnit names ${id}, which is not a head.`);
  }
  const sources = new Set<string>();
  for (const source of request.sources ?? []) {
    if (sources.has(source.id)) throw new Error(`Source ${source.id} is listed twice.`);
    sources.add(source.id);
  }
  const names = new Set<string>();
  for (const doc of request.documents) {
    const sheetProblem = sheetNameProblem(doc.name);
    if (sheetProblem) throw new Error(`Document name "${doc.name}" cannot be a sheet name: ${sheetProblem}. The Checks sheet refers to each document by this name, so it has to be usable as written.`);
    if (names.has(doc.name.toLowerCase())) throw new Error(`Document ${doc.name} is listed twice.`);
    names.add(doc.name.toLowerCase());
    for (const pool of doc.pools ?? []) {
      const head = request.heads.find((candidate) => candidate.id === pool.head);
      if (!head || head.from !== "pool") throw new Error(`Document ${doc.name}: pool ${pool.head} is not a pool head.`);
    }
    for (const group of doc.groups ?? []) for (const key of Object.keys(group.amounts)) {
      const head = request.heads.find((candidate) => candidate.id === key);
      if (!head || head.from !== "group") throw new Error(`Document ${doc.name}: group ${group.key} has an amount for ${key}, which is not a group head.`);
    }
    if (doc.costed) {
      for (const key of Object.keys(doc.costed)) if (!ids.has(key)) throw new Error(`Document ${doc.name}: costed names ${key}, which is not a head.`);
      // A sum and a part of it both costed would put the part into the total twice.
      const costedHere = (head: Head) => isCosted(head, doc);
      for (const head of request.heads.filter((candidate) => candidate.from === "sum" && costedHere(candidate))) {
        for (const part of head.of ?? []) {
          const partHead = request.heads.find((candidate) => candidate.id === part)!;
          if (costedHere(partHead)) throw new Error(`Document ${doc.name}: ${partHead.label} and ${head.label}, which adds it, are both costed; it would be counted twice.`);
        }
      }
    }
  }
}

function buildDocument(request: AllocationRequest, doc: Doc, issues: Issue[]): Built {
  const issue = (message: string) => issues.push({ document: doc.name, message });
  const heads = request.heads;
  // A head the document costs is on its lines even when the request shows it per group only.
  const lineHeads = heads.filter((head) => head.inLines !== false || isCosted(head, doc));
  const groupHeads = heads.filter((head) => head.from === "group");
  const basisKind = doc.basis ?? request.basis ?? "value";
  const lineColumns = request.columns?.line ?? [];
  const groupColumns = request.columns?.group ?? [];
  const sources = new Map((request.sources ?? []).map((source) => [source.id, source]));

  // Numbers first; every formula below carries one of these as its cached value.
  const groups = doc.groups ?? [];
  const groupByKey = new Map(groups.map((group) => [group.key, group]));
  const lines = doc.lines.map((line) => {
    const group = line.group === undefined ? undefined : groupByKey.get(line.group);
    if (line.group !== undefined && !group) issue(`A line points at group ${line.group}, which is not in the document; it carries no group amounts.`);
    const purchase = line.quantity * (line.unitPrice ?? 0);
    if (basisKind === "value" && line.unitPrice === undefined) issue(`A line has no unit price, so its purchase value is 0 and it takes no share of any cost spread by value.`);
    let basis = purchase;
    if (basisKind === "quantity") basis = line.quantity;
    else if (typeof basisKind === "object") {
      const field = line.fields?.[basisKind.field];
      basis = typeof field === "number" ? field : 0;
      if (typeof field !== "number") issue(`A line has no number in ${basisKind.field}, the basis; it takes no share of any cost.`);
    }
    return { line, group, purchase, basis };
  });
  for (const group of groups) {
    const mine = lines.filter((row) => row.group === group);
    const quantity = mine.reduce((sum, row) => sum + row.line.quantity, 0);
    const label = group.label ?? `Group ${group.key}`;
    if (!mine.length) issue(`${label} has no lines; its amounts are not allocated.`);
    else if (group.quantity !== undefined && Math.abs(quantity - group.quantity) > 1e-9) issue(`${label}: the lines add up to ${quantity}, the document to ${group.quantity}.`);
  }
  const groupBasis = new Map(groups.map((group) => [group, lines.filter((row) => row.group === group).reduce((sum, row) => sum + row.basis, 0)]));
  const totalBasis = lines.reduce((sum, row) => sum + row.basis, 0);

  const shares = new Map<string, number>();
  for (const share of doc.shares ?? []) {
    const source = sources.get(share.source);
    const total = source?.amounts[share.of];
    if (!source) issue(`Source ${share.source} is not in the request, so nothing is taken from it.`);
    else if (!total) issue(`${source.label} has no ${share.of} to share by.`);
    shares.set(share.source, source && total ? share.amount / total : 0);
  }
  const pools = new Map<string, Array<{ label: string; amount: number; source?: string; head?: string }>>();
  for (const pool of doc.pools ?? []) {
    pools.set(pool.head, pool.parts.map((part) => {
      if ("amount" in part) return { label: part.label, amount: part.amount };
      const source = sources.get(part.source);
      if (!source) issue(`${part.label}: source ${part.source} is not in the request.`);
      else if (!doc.shares?.some((share) => share.source === part.source)) issue(`${part.label}: the document has no share of ${source.label}.`);
      return { label: part.label, amount: (source?.amounts[part.head] ?? 0) * (shares.get(part.source) ?? 0), source: part.source, head: part.head };
    }));
  }
  const poolTotal = (head: string) => (pools.get(head) ?? []).reduce((sum, part) => sum + part.amount, 0);
  // Cost that has nowhere to go must be said, not dropped: an amount spread over a basis that adds up to nothing is
  // allocated to no line, and the workbook would show zeros as if that were the answer.
  if (lines.some((row) => row.basis < 0)) issue("A line has a negative basis; shares of a cost can then add up to more than the cost.");
  for (const head of lineHeads) {
    if (head.from === "pool" && poolTotal(head.id) !== 0 && !(totalBasis > 0)) {
      issue(`${head.label ?? head.id}: ${fmt(poolTotal(head.id))} is to be spread over the lines, but their basis adds up to ${fmt(totalBasis)}, so none of it is allocated.`);
    }
  }
  for (const head of groupHeads) {
    for (const group of groups) {
      const amount = group.amounts[head.id] ?? 0;
      if (amount !== 0 && !((groupBasis.get(group) ?? 0) > 0) && lines.some((row) => row.group === group)) {
        issue(`${group.label ?? `Group ${group.key}`}: ${fmt(amount)} of ${head.label ?? head.id} is to be spread over its lines, but their basis adds up to ${fmt(groupBasis.get(group) ?? 0)}, so none of it is allocated.`);
      }
    }
  }
  const rateOf = (row: (typeof lines)[number], head: Head): number => {
    if (typeof head.rate === "number") return head.rate;
    const field = row.line.fields?.[head.rate!.field];
    return typeof field === "number" ? field : 0;
  };
  for (const head of heads.filter((candidate) => candidate.from === "rate" && typeof candidate.rate === "object")) {
    const field = (head.rate as { field: string }).field;
    const missing = lines.filter((row) => typeof row.line.fields?.[field] !== "number").length;
    if (missing) issue(`${head.label}: ${missing} line${missing === 1 ? " has" : "s have"} no number in ${field}, the rate, so ${missing === 1 ? "it carries" : "they carry"} none of it.`);
  }
  const lineAmount = (row: (typeof lines)[number], head: Head): number => {
    if (head.from === "rate") return rateOf(row, head) * lineAmount(row, heads.find((candidate) => candidate.id === head.of![0])!);
    if (head.from === "group") {
      const base = row.group ? groupBasis.get(row.group)! : 0;
      return row.group && base > 0 ? (row.group.amounts[head.id] ?? 0) * row.basis / base : 0;
    }
    if (head.from === "pool") return totalBasis > 0 ? poolTotal(head.id) * row.basis / totalBasis : 0;
    return (head.of ?? []).reduce((sum, id) => sum + lineAmount(row, heads.find((candidate) => candidate.id === id)!), 0);
  };
  const computed = lines.map((row) => {
    const amounts = Object.fromEntries(heads.map((head) => [head.id, lineAmount(row, head)]));
    const total = row.purchase + heads.filter((head) => isCosted(head, doc)).reduce((sum, head) => sum + amounts[head.id]!, 0);
    return { ...row, amounts, total };
  });

  // Layout.
  const rows: XlsxCellInput[][] = [];
  const set = (row: number, cells: XlsxCellInput[]) => { while (rows.length < row) rows.push([]); rows[row - 1] = cells; };
  const formats: XlsxNumberFormat[] = [];
  let row = 1;
  set(row++, [request.title ?? "Cost allocation"]);
  set(row++, [doc.title ?? doc.name]);
  const differs = heads.filter((head) => doc.costed?.[head.id] !== undefined && doc.costed[head.id] !== (head.costed !== false));
  const added = differs.filter((head) => isCosted(head, doc)).map((head) => head.label);
  const removed = differs.filter((head) => !isCosted(head, doc)).map((head) => head.label);
  if (added.length) set(row++, [`Costed on this document only: ${added.join(", ")}`]);
  if (removed.length) set(row++, [`Not costed on this document: ${removed.join(", ")}`]);
  if (doc.basis !== undefined && JSON.stringify(doc.basis) !== JSON.stringify(request.basis ?? "value")) {
    set(row++, [`Spread on this document by ${basisKind === "value" ? "purchase value" : basisKind === "quantity" ? "quantity" : basisKind.field}`]);
  }
  row += 1;
  for (const info of doc.info ?? []) set(row++, info);
  if (doc.info?.length) row += 1;

  const shareCell = new Map<string, string>();
  const sourceCells: Built["sourceCells"] = [];
  const poolCell = new Map<string, string>();
  if ((doc.shares ?? []).length || (doc.pools ?? []).length) {
    set(row++, ["Shared costs", null, "Source total", "Share", "This document"]);
    const sharedFirst = row;
    for (const share of doc.shares ?? []) {
      const source = sources.get(share.source);
      const r = row++;
      set(r, [`Share of ${source?.label ?? share.source} (${share.of})`, null, source?.amounts[share.of] ?? null, f(`IF(C${r}=0,0,E${r}/C${r})`, shares.get(share.source) ?? 0), share.amount]);
      shareCell.set(share.source, `$D$${r}`);
      sourceCells.push({ source: share.source, head: share.of, cell: `$E$${r}`, amount: share.amount });
    }
    for (const pool of doc.pools ?? []) {
      const head = heads.find((candidate) => candidate.id === pool.head)!;
      const first = row;
      for (const part of pools.get(pool.head)!) {
        const r = row++;
        if (part.source) {
          const source = sources.get(part.source);
          const share = shareCell.get(part.source);
          set(r, [part.label, null, source?.amounts[part.head!] ?? null, share ? f(share, shares.get(part.source) ?? 0) : 0, f(`C${r}*D${r}`, part.amount)]);
          sourceCells.push({ source: part.source, head: part.head!, cell: `$E$${r}`, amount: part.amount });
        } else set(r, [part.label, null, null, null, part.amount]);
      }
      const r = row++;
      set(r, [`${head.label} total`, null, null, null, first < r ? f(`SUM(E${first}:E${r - 1})`, poolTotal(pool.head)) : 0]);
      poolCell.set(pool.head, `$E$${r}`);
    }
    if (row > sharedFirst) formats.push({ range: `C${sharedFirst}:C${row - 1}`, format: AMOUNT }, { range: `D${sharedFirst}:D${row - 1}`, format: SHARE }, { range: `E${sharedFirst}:E${row - 1}`, format: AMOUNT });
    row += 1;
  }

  // Group table.
  const groupFirst = row + 2;
  const groupLast = groupFirst + groups.length - 1;
  const groupTotal = groupLast + 1;
  const lineTitle = groups.length ? groupTotal + 2 : row;
  const lineHead = lineTitle + 1;
  const lineFirst = lineHead + 1;
  const lineLast = lineFirst + lines.length - 1;
  const lineTotal = lineLast + 1;

  // Line table columns: group key, display fields, quantity, unit price, purchase value, basis (if not value), heads, total, per unit.
  const lc = new Map<string, string>();
  let column = 0;
  const take = (key: string) => { lc.set(key, letters(column)); column += 1; };
  take("group");
  for (const col of lineColumns) take(`field:${col.field}`);
  take("quantity"); take("unitPrice"); take("purchase");
  if (basisKind !== "value") take("basis");
  // A rate per line is shown in its own column, so the rate head's formula reads it from the line.
  const rateFieldHeads = lineHeads.filter((head) => head.from === "rate" && typeof head.rate === "object");
  for (const head of rateFieldHeads) take(`rate:${head.id}`);
  for (const head of lineHeads) take(`head:${head.id}`);
  take("total"); take("unit");
  const perUnitHeads = (request.columns?.perUnit ?? []).map((id) => heads.find((head) => head.id === id)!).filter((head) => lineHeads.includes(head));
  for (const id of request.columns?.perUnit ?? []) {
    if (!perUnitHeads.some((head) => head.id === id)) issue(`${heads.find((head) => head.id === id)!.label} is not on this document's lines, so it has no per-unit column.`);
  }
  for (const head of perUnitHeads) take(`per:${head.id}`);
  const L = (key: string) => `$${lc.get(key)}$${lineFirst}:$${lc.get(key)}$${lineLast}`;
  const basisCol = basisKind === "value" ? lc.get("purchase")! : lc.get("basis")!;

  // Group table columns: key, label, display fields, expected quantity, line quantity, group heads, line basis.
  const gc = new Map<string, string>();
  column = 0;
  const gtake = (key: string) => { gc.set(key, letters(column)); column += 1; };
  gtake("key"); gtake("label");
  for (const col of groupColumns) gtake(`field:${col.field}`);
  gtake("expected"); gtake("lines");
  for (const head of groupHeads) gtake(`head:${head.id}`);
  gtake("basis");
  const groupRow = new Map(groups.map((group, index) => [group, groupFirst + index]));
  if (groups.length) {
    set(groupFirst - 2, ["Groups"]);
    set(groupFirst - 1, ["Group", "Label", ...groupColumns.map((col) => col.label), "Quantity (expected)", "Quantity (lines)", ...groupHeads.map((head) => head.label), "Basis (lines)"]);
    groups.forEach((group, index) => {
      const r = groupFirst + index;
      const mine = lines.filter((line) => line.group === group);
      set(r, [
        group.key, group.label ?? null, ...groupColumns.map((col) => group.fields?.[col.field] ?? null), group.quantity ?? null,
        f(`SUMIFS(${L("quantity")},${L("group")},${gc.get("key")}${r})`, mine.reduce((sum, line) => sum + line.line.quantity, 0)),
        ...groupHeads.map((head) => group.amounts[head.id] ?? null),
        f(`SUMIFS($${basisCol}$${lineFirst}:$${basisCol}$${lineLast},${L("group")},${gc.get("key")}${r})`, groupBasis.get(group)!),
      ]);
    });
    const sumG = (key: string, total: number) => f(`SUM(${gc.get(key)}${groupFirst}:${gc.get(key)}${groupLast})`, total);
    set(groupTotal, [
      "Total", null, ...groupColumns.map(() => null), null,
      sumG("lines", lines.filter((line) => line.group).reduce((sum, line) => sum + line.line.quantity, 0)),
      ...groupHeads.map((head) => sumG(`head:${head.id}`, groups.reduce((sum, group) => sum + (group.amounts[head.id] ?? 0), 0))),
      sumG("basis", [...groupBasis.values()].reduce((sum, basis) => sum + basis, 0)),
    ]);
    if (groupHeads.length) formats.push({ range: `${gc.get(`head:${groupHeads[0]!.id}`)}${groupFirst}:${gc.get(`head:${groupHeads[groupHeads.length - 1]!.id}`)}${groupTotal}`, format: AMOUNT });
    if (basisKind === "value") formats.push({ range: `${gc.get("basis")}${groupFirst}:${gc.get("basis")}${groupTotal}`, format: AMOUNT });
  }

  set(lineTitle, ["Lines"]);
  set(lineHead, ["Group", ...lineColumns.map((col) => col.label), "Quantity", "Unit price", "Purchase value",
    ...(basisKind === "value" ? [] : [typeof basisKind === "object" ? `Basis (${basisKind.field})` : "Basis (quantity)"]),
    ...rateFieldHeads.map((head) => `${head.label} rate`),
    ...lineHeads.map((head) => head.label), "Total cost", "Cost per unit", ...perUnitHeads.map((head) => `${head.label} per unit`)]);
  computed.forEach((entry, index) => {
    const r = lineFirst + index;
    const c = (key: string) => `${lc.get(key)}${r}`;
    const gr = entry.group ? groupRow.get(entry.group) : undefined;
    const headCell = (head: Head): XlsxCellInput => {
      const amount = entry.amounts[head.id]!;
      if (head.from === "group") return gr ? f(`IF($${gc.get("basis")}$${gr}=0,0,$${gc.get(`head:${head.id}`)}$${gr}*${basisCol}${r}/$${gc.get("basis")}$${gr})`, amount) : 0;
      if (head.from === "pool") {
        const pool = poolCell.get(head.id);
        return pool ? f(`IF($${basisCol}$${lineTotal}=0,0,${pool}*${basisCol}${r}/$${basisCol}$${lineTotal})`, amount) : 0;
      }
      if (head.from === "rate") {
        const ofId = head.of![0]!;
        const rate = typeof head.rate === "number" ? String(head.rate) : c(`rate:${head.id}`);
        // The head the rate applies to is normally on the line; when it is not (shown per group only), the rate works on its amount.
        const base = lc.has(`head:${ofId}`) ? c(`head:${ofId}`) : String(entry.amounts[ofId]!);
        return f(`${rate}*${base}`, amount);
      }
      const parts = (head.of ?? []).filter((id) => lc.has(`head:${id}`)).map((id) => c(`head:${id}`));
      return parts.length ? f(parts.join("+"), amount) : 0;
    };
    const costed = lineHeads.filter((head) => isCosted(head, doc)).map((head) => c(`head:${head.id}`));
    set(r, [
      entry.line.group ?? null, ...lineColumns.map((col) => entry.line.fields?.[col.field] ?? null),
      entry.line.quantity, entry.line.unitPrice ?? null, f(`${c("quantity")}*${c("unitPrice")}`, entry.purchase),
      ...(basisKind === "value" ? [] : [basisKind === "quantity" ? f(c("quantity"), entry.basis) : entry.basis]),
      ...rateFieldHeads.map((head) => {
        const value = entry.line.fields?.[(head.rate as { field: string }).field];
        return typeof value === "number" ? value : null;
      }),
      ...lineHeads.map(headCell),
      f([c("purchase"), ...costed].join("+"), entry.total),
      f(`IF(${c("quantity")}=0,0,${c("total")}/${c("quantity")})`, entry.line.quantity ? entry.total / entry.line.quantity : 0),
      ...perUnitHeads.map((head) => f(`IF(${c("quantity")}=0,0,${c(`head:${head.id}`)}/${c("quantity")})`, entry.line.quantity ? entry.amounts[head.id]! / entry.line.quantity : 0)),
    ]);
  });
  const sumL = (key: string, total: number) => f(`SUM(${lc.get(key)}${lineFirst}:${lc.get(key)}${lineLast})`, total);
  const totals = {
    quantity: lines.reduce((sum, line) => sum + line.line.quantity, 0),
    purchaseValue: lines.reduce((sum, line) => sum + line.purchase, 0),
    amounts: Object.fromEntries(heads.map((head) => [head.id, computed.reduce((sum, entry) => sum + entry.amounts[head.id]!, 0)])),
    totalCost: computed.reduce((sum, entry) => sum + entry.total, 0),
  };
  // The amounts are kept exact and shown to the cent. Added up as shown, the lines can differ from the total; when
  // they are more than a cent apart, say so by how much, so nobody finds the gap in the books later.
  const apart = (label: string, shown: number[], total: number) => {
    const sum = shown.reduce((acc, value) => acc + money(value), 0);
    const gap = Math.round((sum - money(total)) * 100) / 100;
    if (Math.abs(gap) > 0.01) issue(`${label}: the lines, each rounded to the cent, add up to ${fmt(sum)}, which is ${fmt(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than the total of ${fmt(total)}.`);
  };
  for (const head of lineHeads) apart(head.label ?? head.id, computed.map((entry) => entry.amounts[head.id]!), totals.amounts[head.id]!);
  apart("Total cost", computed.map((entry) => entry.total), totals.totalCost);
  set(lineTotal, [
    "Total", ...lineColumns.map(() => null), sumL("quantity", totals.quantity), null, sumL("purchase", totals.purchaseValue),
    ...(basisKind === "value" ? [] : [sumL("basis", totalBasis)]),
    ...rateFieldHeads.map(() => null),
    ...lineHeads.map((head) => sumL(`head:${head.id}`, totals.amounts[head.id]!)),
    sumL("total", totals.totalCost), null, ...perUnitHeads.map(() => null),
  ]);
  formats.push({ range: `${lc.get("unitPrice")}${lineFirst}:${lc.get("purchase")}${lineTotal}`, format: AMOUNT });
  if (lineHeads.length) formats.push({ range: `${lc.get(`head:${lineHeads[0]!.id}`)}${lineFirst}:${lc.get(`head:${lineHeads[lineHeads.length - 1]!.id}`)}${lineTotal}`, format: AMOUNT });
  formats.push({ range: `${lc.get("total")}${lineFirst}:${lc.get("unit")}${lineTotal}`, format: AMOUNT });
  if (rateFieldHeads.length) formats.push({ range: `${lc.get(`rate:${rateFieldHeads[0]!.id}`)}${lineFirst}:${lc.get(`rate:${rateFieldHeads[rateFieldHeads.length - 1]!.id}`)}${lineLast}`, format: RATE });
  if (perUnitHeads.length) formats.push({ range: `${lc.get(`per:${perUnitHeads[0]!.id}`)}${lineFirst}:${lc.get(`per:${perUnitHeads[perUnitHeads.length - 1]!.id}`)}${lineLast}`, format: AMOUNT });
  const headTotalCell = new Map(lineHeads.map((head) => [head.id, { cell: `${sheetRef(doc.name)}!$${lc.get(`head:${head.id}`)}$${lineTotal}`, amount: totals.amounts[head.id]! }]));
  const purchaseTotalCell = { cell: `${sheetRef(doc.name)}!$${lc.get("purchase")}$${lineTotal}`, amount: totals.purchaseValue };
  const totalCostCell = { cell: `${sheetRef(doc.name)}!$${lc.get("total")}$${lineTotal}`, amount: totals.totalCost };

  return {
    sheet: { name: doc.name, header: false, rows, formats },
    sourceCells: sourceCells.map((entry) => ({ ...entry, cell: `${sheetRef(doc.name)}!${entry.cell}` })),
    headTotalCell,
    purchaseTotalCell,
    totalCostCell,
    result: {
      name: doc.name,
      shares: Object.fromEntries(shares),
      pools: Object.fromEntries([...pools.keys()].map((head) => [head, money(poolTotal(head))])),
      poolParts: Object.fromEntries([...pools.entries()].map(([head, parts]) => [head, parts.map((part) => ({ ...part, amount: money(part.amount) }))])),
      lines: computed.map((entry) => ({
        ...(entry.line.group !== undefined ? { group: entry.line.group } : {}),
        fields: entry.line.fields ?? {},
        quantity: entry.line.quantity,
        purchaseValue: money(entry.purchase),
        basis: entry.basis,
        amounts: Object.fromEntries(Object.entries(entry.amounts).map(([id, amount]) => [id, money(amount)])),
        totalCost: money(entry.total),
        unitCost: entry.line.quantity ? money(entry.total / entry.line.quantity) : 0,
      })),
      totals: {
        quantity: totals.quantity,
        purchaseValue: money(totals.purchaseValue),
        amounts: Object.fromEntries(Object.entries(totals.amounts).map(([id, amount]) => [id, money(amount)])),
        totalCost: money(totals.totalCost),
      },
    },
  };
}

/** Allocate and write the workbook. Exported for operations that build a request from their own inputs. */
export async function allocateCosts(request: AllocationRequest, extraIssues: Issue[] = []): Promise<AllocationResult> {
  validate(request);
  const issues: Issue[] = [...extraIssues];
  const built = request.documents.map((doc) => ({ doc, built: buildDocument(request, doc, issues) }));

  // Checks sheet: the request's checks, then each source's balance.
  const rows: XlsxCellInput[][] = [[request.title ?? "Cost allocation"], ["Checks"], []];
  const checks: AllocationResult["checks"] = [];
  rows.push(["Document", "Check", "Actual", "Expected", "Status", "Explained", "Explained by"]);
  const checksFirst = rows.length + 1;
  const checkFormats: XlsxNumberFormat[] = [];
  for (const { doc, built: sheet } of built) {
    for (const check of doc.checks ?? []) {
      const r = rows.length + 1;
      let actual: number | undefined;
      let actualCell: XlsxCellInput = null;
      if (typeof check.actual === "number") { actual = check.actual; actualCell = actual; }
      else if (check.actual) {
        const ids = typeof check.actual.sum === "string" ? [check.actual.sum] : check.actual.sum;
        const totals = ids.map((id) => {
          const total = sheet.headTotalCell.get(id);
          if (!total) throw new Error(`Document ${doc.name}: check "${check.label}" sums ${id}, which is not a head on the lines.`);
          return total;
        });
        actual = totals.reduce((sum, total) => sum + total.amount, 0);
        actualCell = f(totals.map((total) => total.cell).join("+"), actual);
      }
      const explained = (check.explained ?? []).reduce((sum, entry) => sum + entry.amount, 0);
      const explainedBy = (check.explained ?? []).map((entry) => `${entry.label} ${fmt(entry.amount)}`).join("; ");
      const tolerance = check.tolerance ?? 0;
      const status = actual === undefined || check.expected === undefined ? "MISSING" : Math.abs(actual + explained - check.expected) <= tolerance ? "OK" : "CHECK";
      if (status === "CHECK") issues.push({ document: doc.name, message: `${check.label}: ${fmt(actual!)}${explained ? ` plus ${fmt(explained)} explained (${explainedBy})` : ""} against ${fmt(check.expected!)}.` });
      rows.push([doc.name, check.label, actualCell, check.expected ?? null,
        status === "MISSING" ? "MISSING" : f(`IF(ABS(C${r}${check.explained?.length ? `+F${r}` : ""}-D${r})<=${tolerance},"OK","CHECK")`, status),
        check.explained?.length ? explained : null, explainedBy || null]);
      checks.push({
        document: doc.name, label: check.label, ...(actual !== undefined ? { actual } : {}), ...(check.expected !== undefined ? { expected: check.expected } : {}),
        ...(check.explained?.length ? { explained: money(explained) } : {}), status,
      });
    }
  }
  if (rows.length >= checksFirst) checkFormats.push({ range: `C${checksFirst}:D${rows.length}`, format: AMOUNT }, { range: `F${checksFirst}:F${rows.length}`, format: AMOUNT });
  const sourceResults: AllocationResult["sources"] = [];
  if (request.sources?.length) {
    rows.push([], ["Source", "Head", "Total", "Allocated before", "This workbook", "Remaining", "Status"]);
    const sourcesFirst = rows.length + 1;
    for (const source of request.sources) {
      const headsOut: AllocationResult["sources"][number]["heads"] = {};
      for (const [head, total] of Object.entries(source.amounts)) {
        const r = rows.length + 1;
        const before = source.allocatedBefore?.[head] ?? 0;
        const cells = built.flatMap((entry) => entry.built.sourceCells.filter((cell) => cell.source === source.id && cell.head === head));
        const used = cells.reduce((sum, cell) => sum + cell.amount, 0);
        const remaining = total - before - used;
        const label = request.heads.find((candidate) => candidate.id === head)?.label ?? head;
        if (remaining < -1) issues.push({ source: source.id, message: `${source.label}, ${label}: ${fmt(before + used)} allocated, more than its total of ${fmt(total)}.` });
        rows.push([source.label, label, total, before, cells.length ? f(cells.map((cell) => cell.cell).join("+"), used) : 0,
          f(`C${r}-D${r}-E${r}`, remaining), f(`IF(F${r}<-1,"OVER-ALLOCATED","OK")`, remaining < -1 ? "OVER-ALLOCATED" : "OK")]);
        headsOut[head] = { total: money(total), allocatedBefore: money(before), thisWorkbook: money(used), remaining: money(remaining) };
      }
      sourceResults.push({ id: source.id, heads: headsOut });
    }
    if (rows.length >= sourcesFirst) checkFormats.push({ range: `C${sourcesFirst}:F${rows.length}`, format: AMOUNT });
  }
  // Cost carried forward: the source heads documents take as cost (pool parts), added over every source. The
  // head a share is worked out by (an assessable value, say) is not cost and is left out.
  let carriedForward: AllocationResult["carriedForward"];
  const sourceHeadsTaken = request.documents.flatMap((doc) => (doc.pools ?? []).flatMap((pool) => pool.parts.flatMap((part) => ("source" in part ? [part.head] : []))));
  const costHeads = [...new Set(sourceHeadsTaken)];
  if (sourceResults.length && costHeads.length) {
    const held = request.carriedForwardIn;
    rows.push([], [held ? `Cost carried forward in ${held}` : "Cost carried forward (not yet allocated)"],
      ["Head", null, "At the start", "Taken by this workbook", "Carried forward"]);
    const first = rows.length + 1;
    const headsOut: NonNullable<AllocationResult["carriedForward"]>["heads"] = {};
    for (const head of costHeads) {
      const label = request.heads.find((candidate) => candidate.id === head)?.label ?? head;
      const of = sourceResults.map((source) => source.heads[head]).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      const opening = of.reduce((sum, entry) => sum + entry.total - entry.allocatedBefore, 0);
      const taken = of.reduce((sum, entry) => sum + entry.thisWorkbook, 0);
      const r = rows.length + 1;
      rows.push([label, null, money(opening), money(taken), f(`C${r}-D${r}`, money(opening - taken))]);
      headsOut[head] = { opening: money(opening), thisWorkbook: money(taken), closing: money(opening - taken) };
    }
    const last = rows.length;
    const total = Object.values(headsOut).reduce((acc, entry) => ({ opening: acc.opening + entry.opening, thisWorkbook: acc.thisWorkbook + entry.thisWorkbook, closing: acc.closing + entry.closing }), { opening: 0, thisWorkbook: 0, closing: 0 });
    rows.push(["Total", null, f(`SUM(C${first}:C${last})`, money(total.opening)), f(`SUM(D${first}:D${last})`, money(total.thisWorkbook)), f(`SUM(E${first}:E${last})`, money(total.closing))]);
    checkFormats.push({ range: `C${first}:E${rows.length}`, format: AMOUNT });
    carriedForward = { ...(held ? { heldIn: held } : {}), heads: headsOut, total: { opening: money(total.opening), thisWorkbook: money(total.thisWorkbook), closing: money(total.closing) } };
  }
  // Total cost by document, as the sum of its parts: purchase value plus each head the document costs. A head is in
  // a column when any document costs it; a document that does not leaves the cell empty. The total is the sum of the
  // row and is tied to the document sheet's own total, so an edit to a sheet that breaks the sum shows here.
  const partHeads = request.heads.filter((head) => request.documents.some((doc) => isCosted(head, doc)));
  rows.push([], ["Total cost by document"], ["Document", "Purchase value", ...partHeads.map((head) => head.label), "Total cost", "Total on the sheet", "Status"]);
  const buildFirst = rows.length + 1;
  const sumCol = letters(partHeads.length + 1);
  const totalCol = letters(partHeads.length + 2);
  const sheetCol = letters(partHeads.length + 3);
  const costBuildUp: NonNullable<AllocationResult["costBuildUp"]> = [];
  for (const { doc, built: sheet } of built) {
    const r = rows.length + 1;
    const parts = partHeads.map((head) => (isCosted(head, doc) ? sheet.headTotalCell.get(head.id) : undefined));
    const sum = sheet.purchaseTotalCell.amount + parts.reduce((acc, part) => acc + (part?.amount ?? 0), 0);
    // Compared before rounding: two sums that differ only in the order of adding can land either side of a half cent,
    // and rounded separately they would look a cent (plus floating-point noise) apart.
    const status = Math.abs(sum - sheet.totalCostCell.amount) <= 0.01 ? "OK" : "CHECK";
    if (status === "CHECK") issues.push({ document: doc.name, message: `Total cost ${fmt(sheet.totalCostCell.amount)} is not the sum of its parts, ${fmt(sum)}.` });
    rows.push([doc.name, f(sheet.purchaseTotalCell.cell, sheet.purchaseTotalCell.amount),
      ...parts.map((part) => (part ? f(part.cell, part.amount) : null)),
      f(`SUM(B${r}:${sumCol}${r})`, money(sum)), f(sheet.totalCostCell.cell, sheet.totalCostCell.amount),
      f(`IF(ABS(${totalCol}${r}-${sheetCol}${r})<=0.01,"OK","CHECK")`, status)]);
    costBuildUp.push({
      document: doc.name,
      purchaseValue: money(sheet.purchaseTotalCell.amount),
      heads: Object.fromEntries(partHeads.flatMap((head, index) => (parts[index] ? [[head.id, money(parts[index]!.amount)]] : []))),
      totalCost: money(sum),
      status,
    });
  }
  const buildLast = rows.length;
  rows.push(["Total", ...Array.from({ length: partHeads.length + 3 }, (_, index) => {
    const col = letters(index + 1);
    const amount = index === 0 ? costBuildUp.reduce((acc, entry) => acc + entry.purchaseValue, 0)
      : index <= partHeads.length ? costBuildUp.reduce((acc, entry) => acc + (entry.heads[partHeads[index - 1]!.id] ?? 0), 0)
      : costBuildUp.reduce((acc, entry) => acc + entry.totalCost, 0);
    return f(`SUM(${col}${buildFirst}:${col}${buildLast})`, money(amount));
  })]);
  checkFormats.push({ range: `B${buildFirst}:${sheetCol}${rows.length}`, format: AMOUNT });
  rows.push([], ["Issues"], ["Document", "Source", "Issue"], ...issues.map((issue) => [issue.document ?? null, issue.source ?? null, issue.message]));
  if (!issues.length) rows.push([null, null, "None"]);

  const workbook = await writeXlsxWorkbook([{ name: "Checks", header: false, rows, formats: checkFormats }, ...built.map((entry) => entry.built.sheet)]);
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  const { createHash } = await import("node:crypto");
  await mkdir(dirname(request.path), { recursive: true });
  await writeFile(request.path, workbook.bytes);
  return {
    path: request.path,
    sha256: createHash("sha256").update(workbook.bytes).digest("hex"),
    bytes: workbook.bytes.byteLength,
    sheets: workbook.sheets,
    documents: built.map((entry) => entry.built.result),
    sources: sourceResults,
    checks,
    issues,
    costBuildUp,
    ...(carriedForward ? { carriedForward } : {}),
  };
}

export const allocateCostsTool = defineFinanceTool({
  name: "costing.allocate",
  title: "Allocate costs to lines (rules as data)",
  description: "Allocate costs to lines and write a formula workbook with a Checks sheet. The request is data: heads (group amounts spread within a group of lines, pools spread over a document, sums of heads, rate heads that are a rate times another head on the line with one rate or a rate per line such as a product master's duty rate; costed or shown only), shared sources documents take a share of (by one source head), pools made of fixed amounts and source shares, groups with amounts and expected quantities, lines with quantity, unit price and display fields, the spreading basis (purchase value, quantity or a numeric line field) and checks (a figure, or the total of one or more heads, against what it should equal, with known differences named in explained). columns.perUnit adds per-unit columns for chosen heads. A document can cost a head differently from the rest (costed: a tax recovered as input credit, costed on a sample bill where it is not). carriedForwardIn names where cost not yet allocated is held (for example prepaid); the Checks sheet then shows the source cost at the start, taken by this workbook and carried forward. The Checks sheet also gives each document's total cost as the sum of its parts (purchase value and each costed head, the amounts its purchase entry carries), tied to the document's sheet. A document can set its own basis (free samples at a unit price of 0 are spread by quantity). Used for import landed cost, freight and overhead re-charges, or any spread of costs over items. Returns per-line costs, source balances, the cost build-up per document, the cost carried forward, check results and issues.",
  category: "calculation",
  sideEffect: "artifact",
  inputSchema: allocationRequestSchema,
  outputSchema: allocationResultSchema,
  async run(input) {
    return allocateCosts(input);
  },
});

export const allocationOperations: FinanceTool[] = [allocateCostsTool];
