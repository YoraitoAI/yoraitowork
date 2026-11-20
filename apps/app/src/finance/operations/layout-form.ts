import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { readPdfLines, type PdfLine, type PdfPageLines, type PdfWord } from "./pdf-words";

/**
 * Reads a fixed-layout form (a customs declaration, a bank's printed statement, a government return) from a text PDF by
 * position, following a spec that is plain data. The spec says which pages hold which part of the form, where each
 * value sits relative to a label or a column heading, how repeated rows and blocks start and end, which fields are
 * derived, and which totals must agree. No form-specific code: a new layout is a new spec.
 *
 * Positions come from pdfium (see pdf-words.ts). A column heading is a numbered label ("1.BCD", "14.TOTAL DUTY");
 * unnumbered words extend the label before them, and a label printed twice on a line gets "#2" on its second use.
 * Column keys in a spec are those labels without the number, upper-cased and with single spaces ("TOTAL DUTY").
 */

// ---------------------------------------------------------------------------------------------------------------
// Spec

const fieldType = z.enum(["string", "number", "integer"]);
const fieldSpec = z.union([
  z.string().min(1),
  z.object({
    field: z.string().min(1),
    type: fieldType.optional(),
    /** The value must match this pattern, or it is left out. */
    match: z.string().optional(),
    /** Values that mean "nothing printed" (for example "0" in an unused reference). */
    blank: z.array(z.string()).optional(),
    /** Join with what an earlier row put in this field instead of keeping the first value. */
    append: z.boolean().optional(),
  }),
]);
export type LayoutFieldSpec = z.infer<typeof fieldSpec>;

const pickSpec = z.object({
  field: z.string().min(1),
  /** 0-based word position; negative counts from the end. Without it, the first word matching `match`. */
  index: z.number().int().optional(),
  match: z.string().optional(),
  type: fieldType.optional(),
});

/** Which side of a column a reader keeps, for headings that print two tables side by side. */
const sideSpec = z.object({ split: z.string().min(1), take: z.enum(["left", "right"]), slack: z.number().optional() });

const textSpec = z.object({
  field: z.string().min(1),
  /** Text starts after the value printed under this column (when one is within `within` points of it), or at the column. */
  afterValueOf: z.string().min(1),
  within: z.number().optional(),
  /** Text ends before this column. */
  before: z.string().min(1),
});

type Reader =
  | { kind: "after"; label: string[]; fields: z.infer<typeof pickSpec>[] }
  | { kind: "below"; line: string; fields: z.infer<typeof pickSpec>[] }
  | { kind: "grid"; heading: string; columns: Record<string, LayoutFieldSpec>; into?: string; list?: string; row?: number;
      until?: string; stopAtHeading?: boolean; side?: z.infer<typeof sideSpec>; require?: string[]; ifAny?: boolean }
  | { kind: "words"; pattern: string; list: string; fields: Record<string, { group: number; type?: z.infer<typeof fieldType> }> }
  | { kind: "rows"; heading: string; columns: Record<string, LayoutFieldSpec>; startWhen: Record<string, string>;
      text?: z.infer<typeof textSpec>; into?: string; list?: string; stop?: string }
  | { kind: "blocks"; start: string; list: string; require?: string[]; name?: string; readers: Reader[] }
  | { kind: "labeledGrid"; heading: string; list: string; nameField: string; rows: Array<{ label: string; field: string; type?: z.infer<typeof fieldType> }>;
      keepIf?: string[]; stop?: string };

const readerSchema: z.ZodType<Reader> = z.lazy(() => z.union([
  z.object({ kind: z.literal("after"), label: z.array(z.string().min(1)).min(1), fields: z.array(pickSpec).min(1) }),
  z.object({ kind: z.literal("below"), line: z.string().min(1), fields: z.array(pickSpec).min(1) }),
  z.object({
    kind: z.literal("grid"), heading: z.string().min(1), columns: z.record(z.string(), fieldSpec),
    into: z.string().optional(), list: z.string().optional(), row: z.number().int().positive().optional(),
    until: z.string().optional(), stopAtHeading: z.boolean().optional(), side: sideSpec.optional(),
    require: z.array(z.string()).optional(), ifAny: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("words"), pattern: z.string().min(1), list: z.string().min(1),
    fields: z.record(z.string(), z.object({ group: z.number().int().positive(), type: fieldType.optional() })),
  }),
  z.object({
    kind: z.literal("rows"), heading: z.string().min(1), columns: z.record(z.string(), fieldSpec),
    startWhen: z.record(z.string(), z.string()), text: textSpec.optional(),
    into: z.string().optional(), list: z.string().optional(), stop: z.string().optional(),
  }),
  z.object({
    kind: z.literal("blocks"), start: z.string().min(1), list: z.string().min(1), require: z.array(z.string()).optional(),
    name: z.string().optional(), readers: z.array(readerSchema),
  }),
  z.object({
    kind: z.literal("labeledGrid"), heading: z.string().min(1), list: z.string().min(1), nameField: z.string().min(1),
    rows: z.array(z.object({ label: z.string().min(1), field: z.string().min(1), type: fieldType.optional() })).min(1),
    keepIf: z.array(z.string()).optional(), stop: z.string().optional(),
  }),
]));

const pageRuleSchema = z.object({
  /** A page belongs to this part when one of its lines matches. The first matching rule wins. */
  title: z.string().min(1),
  /** Each page (or each run of pages with the same key) fills one record of `list`; later pages only fill gaps. */
  record: z.object({
    list: z.string().min(1),
    key: z.string().min(1),
    keyFromTitle: z.string().optional(),
    require: z.array(z.string()).optional(),
    name: z.string().optional(),
    sortBy: z.string().optional(),
  }).optional(),
  readers: z.array(readerSchema),
});

const deriveSchema = z.union([
  /** Sum of a path, for example "items[].assessableValue" or "duties[head=BCD].amount". */
  z.object({ set: z.string().min(1), each: z.string().optional(), sum: z.string().min(1), round: z.number().int().optional() }),
  z.object({ set: z.string().min(1), each: z.string().optional(), map: z.object({ from: z.string(), values: z.record(z.string(), z.string()), default: z.string() }) }),
]);

type Check =
  | { near: [string, string]; tolerance?: string | number; when?: string[]; each?: string; message: string }
  | { equal: [string, string]; when?: string[]; each?: string; message: string }
  | { present: string; each?: string; message: string }
  | { each?: string; find: { list: string; match: Record<string, string>; as: string }; missing?: string; then?: Check[] };

const checkSchema: z.ZodType<Check> = z.lazy(() => z.union([
  z.object({ near: z.tuple([z.string(), z.string()]), tolerance: z.union([z.string(), z.number()]).optional(), when: z.array(z.string()).optional(), each: z.string().optional(), message: z.string() }),
  z.object({ equal: z.tuple([z.string(), z.string()]), when: z.array(z.string()).optional(), each: z.string().optional(), message: z.string() }),
  z.object({ present: z.string(), each: z.string().optional(), message: z.string() }),
  z.object({
    each: z.string().optional(),
    find: z.object({ list: z.string(), match: z.record(z.string(), z.string()), as: z.string() }),
    missing: z.string().optional(),
    then: z.array(checkSchema).optional(),
  }),
]));

export const layoutSpecSchema = z.object({
  name: z.string().min(1),
  /** Every pattern must match a line somewhere in the file, or the file is refused with `message`. */
  identify: z.object({ lines: z.array(z.string().min(1)).min(1), message: z.string() }),
  /** Read from every page; the first page that yields `distinct.field` supplies the document fields. */
  header: z.array(readerSchema).optional(),
  /** Refuse a file whose pages disagree on this header field (two documents in one file). */
  distinct: z.object({ field: z.string(), message: z.string() }).optional(),
  /** Starting values, so a part that is not printed still comes out as {} or []. */
  defaults: z.record(z.string(), z.unknown()).optional(),
  pages: z.array(pageRuleSchema),
  /** Pages the layout knowingly does not read (a cover or instructions page): a page matching one of these patterns is not reported as unread. */
  ignorePages: z.array(z.string().min(1)).optional(),
  derive: z.array(deriveSchema).optional(),
  checks: z.array(checkSchema).optional(),
});
export type LayoutSpec = z.infer<typeof layoutSpecSchema>;
type Data = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// Positions

/** A value may start this far left of its column heading (values are centred under some headings). */
const COLUMN_SLACK = 8;
type Column = { label: string; x: number };

const lineText = (line: PdfLine | undefined): string => (line ? line.words.map((word) => word.text).join(" ") : "");
const compact = (label: string): string => label.replace(/^\d+\.\s*/, "").replace(/\s+/g, " ").trim().toUpperCase();

/** Column headings on a line: numbered labels, extended by the unnumbered words after them. */
export function headings(line: PdfLine): Column[] {
  const columns: Column[] = [];
  for (const word of line.words) {
    if (/^\d+\./.test(word.text)) columns.push({ label: word.text, x: word.x0 });
    else if (columns.length) columns[columns.length - 1]!.label += ` ${word.text}`;
  }
  const seen = new Map<string, number>();
  return columns.map((column) => {
    const label = compact(column.label);
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return { label: count === 1 ? label : `${label}#${count}`, x: column.x };
  });
}

/** The words of a value line by column heading (each word goes to the last heading starting left of it). */
export function underHeadings(columns: Column[], words: PdfWord[]): Map<string, { text: string; words: PdfWord[] }> {
  const values = new Map<string, { text: string; words: PdfWord[] }>();
  for (const word of words) {
    let owner: Column | undefined;
    for (const column of columns) if (column.x <= word.x0 + COLUMN_SLACK) owner = column;
    if (!owner) continue;
    const current = values.get(owner.label);
    values.set(owner.label, current ? { text: `${current.text} ${word.text}`, words: [...current.words, word] } : { text: word.text, words: [word] });
  }
  return values;
}

function findLine(lines: PdfLine[], pattern: RegExp, from = 0, to = lines.length): number {
  for (let index = from; index < Math.min(to, lines.length); index += 1) if (pattern.test(lineText(lines[index]))) return index;
  return -1;
}

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  // Accounting notation: (250.00) is -250.00.
  const bracketed = /^\(\s*(.+?)\s*\)$/.exec(value.trim());
  const cleaned = (bracketed ? bracketed[1]! : value).replace(/,/g, "");
  if (!/^-?\d*\.?\d+$/.test(cleaned)) return undefined;
  const number = Number(cleaned);
  if (!Number.isFinite(number)) return undefined;
  return bracketed ? -Math.abs(number) : number;
}

function typed(value: string | undefined, type: z.infer<typeof fieldType> | undefined): string | number | undefined {
  if (value === undefined) return undefined;
  if (type === "number") return toNumber(value);
  if (type === "integer") {
    const number = toNumber(value);
    return number !== undefined && Number.isInteger(number) ? number : undefined;
  }
  return value;
}

// ---------------------------------------------------------------------------------------------------------------
// Data paths: "a.b.c" for objects

function getPath(data: unknown, path: string): unknown {
  let current = data;
  for (const part of path.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Data)[part];
  }
  return current;
}

function setPath(data: Data, path: string, value: unknown, mode: "set" | "first" | "append" = "set"): void {
  const parts = path.split(".");
  let current: Data = data;
  for (const part of parts.slice(0, -1)) {
    if (!current[part] || typeof current[part] !== "object") current[part] = {};
    current = current[part] as Data;
  }
  const last = parts[parts.length - 1]!;
  if (value === undefined) return;
  if (mode === "first" && current[last] !== undefined) return;
  if (mode === "append" && typeof current[last] === "string" && typeof value === "string") {
    current[last] = `${current[last]} ${value}`.trim();
    return;
  }
  current[last] = value;
}

function listAt(data: Data, path: string): Data[] {
  const existing = getPath(data, path);
  if (Array.isArray(existing)) return existing as Data[];
  const created: Data[] = [];
  setPath(data, path, created);
  return created;
}

// ---------------------------------------------------------------------------------------------------------------
// Readers

type Ctx = { page: number; warnings: string[]; mode: "set" | "first" };

/** A warning that names the page it came from; the same message on the same page is reported once. */
function pageWarn(ctx: Ctx): (message: string) => void {
  return (message) => {
    const full = `Page ${ctx.page}: ${message}`;
    if (!ctx.warnings.includes(full)) ctx.warnings.push(full);
  };
}

function fieldOf(spec: LayoutFieldSpec): Exclude<LayoutFieldSpec, string> {
  return typeof spec === "string" ? { field: spec } : spec;
}

/** `warn` is given when a value that cannot be read should be reported; probing reads pass nothing. */
function columnValues(columns: Record<string, LayoutFieldSpec>, values: Map<string, { text: string }>, into: Data, mode: "set" | "first", warn?: (message: string) => void) {
  for (const [label, raw] of Object.entries(columns)) {
    const spec = fieldOf(raw);
    const text = values.get(label.toUpperCase())?.text;
    if (text === undefined || spec.blank?.includes(text)) continue;
    if (spec.match && !new RegExp(spec.match).test(text)) continue;
    const value = typed(text, spec.type);
    if (value === undefined && (spec.type === "number" || spec.type === "integer")) warn?.(`${label.toLowerCase()} reads "${text}", which is not ${spec.type === "integer" ? "a whole number" : "a number"}, so ${spec.field} was not read.`);
    setPath(into, spec.field, value, spec.append ? "append" : mode);
  }
}

function pickWords(words: string[], picks: z.infer<typeof pickSpec>[], into: Data, mode: "set" | "first", warn?: (message: string) => void) {
  for (const pick of picks) {
    const pattern = pick.match ? new RegExp(pick.match) : undefined;
    let text: string | undefined;
    if (pick.index !== undefined) {
      text = words[pick.index < 0 ? words.length + pick.index : pick.index];
      if (text !== undefined && pattern && !pattern.test(text)) text = undefined;
    } else if (pattern) text = words.find((word) => pattern.test(word));
    const value = typed(text, pick.type);
    if (text !== undefined && value === undefined && (pick.type === "number" || pick.type === "integer")) warn?.(`"${text}" is not ${pick.type === "integer" ? "a whole number" : "a number"}, so ${pick.field} was not read.`);
    setPath(into, pick.field, value, mode);
  }
}

function sideWords(columns: Column[], words: PdfWord[], side?: z.infer<typeof sideSpec>): { columns: Column[]; words: PdfWord[] } {
  if (!side) return { columns, words };
  const split = columns.find((column) => column.label === side.split.toUpperCase())?.x ?? Number.POSITIVE_INFINITY;
  const slack = side.slack ?? 15;
  return side.take === "left"
    ? { columns: columns.filter((column) => column.x < split), words: words.filter((word) => word.x0 < split - slack) }
    : { columns: columns.filter((column) => column.x >= split), words: words.filter((word) => word.x0 >= split - slack) };
}

function hasAll(record: Data, fields: string[] | undefined): boolean {
  return (fields ?? []).every((field) => getPath(record, field) !== undefined && getPath(record, field) !== "");
}

function runReader(reader: Reader, lines: PdfLine[], target: Data, ctx: Ctx): void {
  switch (reader.kind) {
    case "after": {
      for (const line of lines) {
        const words = line.words.map((word) => word.text);
        for (let at = 0; at + reader.label.length <= words.length; at += 1) {
          if (reader.label.every((part, offset) => words[at + offset] === part)) {
            pickWords(words.slice(at + reader.label.length), reader.fields, target, ctx.mode, pageWarn(ctx));
            return;
          }
        }
      }
      return;
    }
    case "below": {
      const at = findLine(lines, new RegExp(reader.line));
      if (at >= 0) pickWords(lines[at + 1]?.words.map((word) => word.text) ?? [], reader.fields, target, ctx.mode, pageWarn(ctx));
      return;
    }
    case "grid": {
      const at = findLine(lines, new RegExp(reader.heading));
      if (at < 0) return;
      const all = headings(lines[at]!);
      const until = reader.until ? new RegExp(reader.until) : undefined;
      const first = at + (reader.row ?? 1);
      const last = reader.list ? lines.length - 1 : first;
      for (let index = first; index <= last && index < lines.length; index += 1) {
        const line = lines[index]!;
        if (until?.test(lineText(line))) break;
        if (reader.stopAtHeading && /^\d+\./.test(line.words[0]?.text ?? "")) break;
        const { columns, words } = sideWords(all, line.words, reader.side);
        const values = underHeadings(columns, words);
        if (reader.list) {
          const record: Data = {};
          columnValues(reader.columns, values, record, "set", pageWarn(ctx));
          if (Object.keys(record).length && hasAll(record, reader.require)) listAt(target, reader.list).push(record);
          continue;
        }
        const probe: Data = {};
        columnValues(reader.columns, values, probe, "set");
        if (reader.ifAny && !Object.keys(probe).length) continue;
        let into = target;
        if (reader.into) {
          into = (getPath(target, reader.into) as Data | undefined) ?? {};
          setPath(target, reader.into, into);
        }
        columnValues(reader.columns, values, into, ctx.mode, pageWarn(ctx));
      }
      return;
    }
    case "words": {
      const pattern = new RegExp(reader.pattern);
      for (const line of lines) {
        for (const word of line.words) {
          const match = pattern.exec(word.text);
          if (!match) continue;
          const record: Data = {};
          for (const [field, spec] of Object.entries(reader.fields)) setPath(record, field, typed(match[spec.group], spec.type));
          listAt(target, reader.list).push(record);
        }
      }
      return;
    }
    case "rows": {
      const at = findLine(lines, new RegExp(reader.heading));
      if (at < 0) return;
      const columns = headings(lines[at]!);
      const x = (label: string) => columns.find((column) => column.label === label.toUpperCase())?.x;
      const stop = reader.stop ? new RegExp(reader.stop) : undefined;
      const startWhen = Object.entries(reader.startWhen).map(([label, pattern]) => [label.toUpperCase(), new RegExp(pattern)] as const);
      const text = reader.text;
      const textStart = text ? x(text.afterValueOf) ?? 0 : 0;
      const textEnd = text ? x(text.before) ?? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY;
      const within = text?.within ?? 25;
      let current: Data | undefined;
      for (let index = at + 1; index < lines.length; index += 1) {
        const line = lines[index]!;
        if (stop?.test(lineText(line))) break;
        let textWords: PdfWord[] = [];
        if (text) {
          // A value printed under `afterValueOf` ends where the text begins; without one the text starts at that column.
          const value = line.words.find((word) => word.x0 >= textStart - COLUMN_SLACK && word.x0 < textStart + within);
          const from = value ? value.x1 : textStart - 0.001;
          textWords = line.words.filter((word) => word !== value && word.x0 > from && word.x0 < textEnd - COLUMN_SLACK);
        }
        const values = underHeadings(columns, line.words.filter((word) => !textWords.includes(word)));
        if (startWhen.every(([label, pattern]) => pattern.test(values.get(label)?.text ?? ""))) {
          if (!reader.list && current) break; // one record: only the first row
          const record: Data = {};
          columnValues(reader.columns, values, record, "set", pageWarn(ctx));
          if (text) record[text.field] = textWords.map((word) => word.text).join(" ");
          if (reader.list) {
            listAt(target, reader.list).push(record);
            current = record;
          } else {
            current = reader.into ? (getPath(target, reader.into) as Data | undefined) ?? {} : target;
            if (reader.into) setPath(target, reader.into, current);
            for (const [key, value] of Object.entries(record)) setPath(current, key, value, ctx.mode);
          }
        } else if (current && text && textWords.length && textWords.length === line.words.length) {
          current[text.field] = `${current[text.field] ?? ""} ${textWords.map((word) => word.text).join(" ")}`.trim();
        }
      }
      return;
    }
    case "blocks": {
      const start = new RegExp(reader.start);
      const starts: number[] = [];
      lines.forEach((line, index) => { if (start.test(lineText(line))) starts.push(index); });
      starts.forEach((from, position) => {
        const block = lines.slice(from, starts[position + 1] ?? lines.length);
        const record: Data = {};
        for (const inner of reader.readers) runReader(inner, block, record, { ...ctx, mode: "set" });
        if (!hasAll(record, reader.require)) {
          ctx.warnings.push(`Page ${ctx.page}: a ${reader.name ?? "block"} without ${(reader.require ?? []).join(" and ")} was skipped.`);
          return;
        }
        listAt(target, reader.list).push(record);
      });
      return;
    }
    case "labeledGrid": {
      const heading = new RegExp(reader.heading);
      const stop = reader.stop ? new RegExp(reader.stop) : heading;
      const list = listAt(target, reader.list);
      for (let at = 0; at < lines.length; at += 1) {
        if (!heading.test(lineText(lines[at]))) continue;
        const columns = headings(lines[at]!);
        if (!columns.length) continue;
        const labelEnd = columns[0]!.x - 15;
        const entries = new Map<string, Data>(columns.map((column) => [column.label, { [reader.nameField]: column.label }]));
        for (let index = at + 1; index < lines.length; index += 1) {
          const line = lines[index]!;
          if (stop.test(lineText(line))) break;
          const label = line.words.filter((word) => word.x0 < labelEnd).map((word) => word.text).join(" ");
          const row = reader.rows.find((candidate) => new RegExp(candidate.label).test(label));
          if (!row) continue;
          for (const [head, value] of underHeadings(columns, line.words.filter((word) => word.x0 >= labelEnd))) {
            setPath(entries.get(head)!, row.field, typed(value.text, row.type));
          }
        }
        const keep = reader.keepIf ?? reader.rows.map((row) => row.field);
        list.push(...[...entries.values()].filter((entry) => keep.some((field) => Boolean(entry[field]))));
      }
      return;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Derived fields and checks

/** Values at a path with list steps: "items[]", "duties[head=BCD]"; the last part may name a field of each. */
function select(data: unknown, path: string): unknown[] {
  let current: unknown[] = [data];
  for (const part of path.split(".")) {
    const list = /^([^[]+)\[(?:([^=\]]+)=([^\]]*))?\]$/.exec(part);
    const next: unknown[] = [];
    for (const value of current) {
      if (value === null || typeof value !== "object") continue;
      if (list) {
        const items = (value as Data)[list[1]!];
        if (!Array.isArray(items)) continue;
        for (const item of items) if (!list[2] || String((item as Data)[list[2]]) === list[3]) next.push(item);
      } else next.push((value as Data)[part]);
    }
    current = next;
  }
  return current;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

function scopes(root: Data, each: string | undefined): Data[] {
  return each ? (select(root, `${each}[]`) as Data[]) : [root];
}

/** An expression: a number, a path (from the current item; "$." from the root), count(path) or max(a, b). */
function evaluate(expression: string | number, scope: Data, root: Data): number | string | undefined {
  if (typeof expression === "number") return expression;
  const text = expression.trim();
  const call = /^(count|sum|max)\((.*)\)$/.exec(text);
  if (call) {
    if (call[1] === "max") return Math.max(...call[2]!.split(",").map((part) => Number(evaluate(part, scope, root) ?? 0)));
    const [base, path] = call[2]!.startsWith("$.") ? [root, call[2]!.slice(2)] : [scope, call[2]!];
    if (call[1] === "count") return select(base, `${path}[]`).length;
    return round(select(base, path).reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0), 6);
  }
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  const value = text.startsWith("$.") ? getPath(root, text.slice(2)) : getPath(scope, text);
  return typeof value === "number" || typeof value === "string" ? value : undefined;
}

function fill(message: string, values: Record<string, unknown>, scope: Data): string {
  return message.replace(/\{([^}]+)\}/g, (_match, key: string) => String(values[key] ?? getPath(scope, key) ?? ""));
}

function runCheck(check: Check, scope: Data, root: Data, warnings: string[]): void {
  for (const item of check.each ? (select(scope, `${check.each}[]`) as Data[]) : [scope]) {
    if ("find" in check) {
      const match = Object.entries(check.find.match);
      const base = check.find.list.startsWith("$.") ? root : item;
      const found = (select(base, `${check.find.list.replace(/^\$\./, "")}[]`) as Data[])
        .find((candidate) => match.every(([key, path]) => candidate[key] === evaluate(path, item, root)));
      if (!found) {
        if (check.missing) warnings.push(fill(check.missing, {}, item));
        continue;
      }
      for (const next of check.then ?? []) runCheck(next, { ...item, [check.find.as]: found }, root, warnings);
      continue;
    }
    if ("present" in check) {
      if (evaluate(check.present, item, root) === undefined) warnings.push(fill(check.message, {}, item));
      continue;
    }
    const [left, right] = "near" in check ? check.near : check.equal;
    const a = evaluate(left, item, root);
    const b = evaluate(right, item, root);
    // A check with its own `when` is optional by design and is skipped quietly when those values are absent. Otherwise a
    // missing value means the check could not run, which is not the same as passing, so say so.
    if (check.when) {
      if (check.when.some((path) => evaluate(path, item, root) === undefined)) continue;
    } else {
      const missing = [left, right].filter((path) => evaluate(path, item, root) === undefined);
      if (missing.length) { warnings.push(`A check was not run because ${missing.join(" and ")} could not be read.`); continue; }
    }
    if (a === undefined || b === undefined) continue;
    const failed = "near" in check
      ? Math.abs(Number(a) - Number(b)) > Number(evaluate(check.tolerance ?? 0, item, root) ?? 0)
      : a !== b;
    if (failed) warnings.push(fill(check.message, { a, b }, item));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The reader

export function readLayoutForm(pages: PdfPageLines[], spec: LayoutSpec): { data: Data; warnings: string[] } {
  const warnings: string[] = [];
  const blank = pages.filter((page) => page.lines.length === 0).map((page) => page.page);
  if (blank.length) warnings.push(`Page${blank.length === 1 ? "" : "s"} ${blank.join(", ")} ${blank.length === 1 ? "has" : "have"} no text layer and ${blank.length === 1 ? "was" : "were"} not read.`);
  for (const page of pages) {
    const straight = page.lines.reduce((sum, line) => sum + line.words.reduce((count, word) => count + word.text.length, 0), 0);
    if (page.turnedChars && page.turnedChars >= Math.max(straight, 1) && page.lines.length >= 0) {
      warnings.push(`Page ${page.page}: most of its text (${page.turnedChars} characters) is drawn turned and is skipped as watermark text, so the page may be sideways. Turn it upright and read it again.`);
    }
  }
  const allLines = pages.flatMap((page) => page.lines);
  if (!spec.identify.lines.every((pattern) => findLine(allLines, new RegExp(pattern)) >= 0)) throw new Error(spec.identify.message);

  const data: Data = structuredClone(spec.defaults ?? {}) as Data;
  if (spec.header?.length) {
    const headers = pages.filter((page) => page.lines.length).map((page) => {
      const header: Data = {};
      for (const reader of spec.header!) runReader(reader, page.lines, header, { page: page.page, warnings, mode: "set" });
      return header;
    });
    const key = spec.distinct?.field;
    const first = key ? headers.find((header) => getPath(header, key) !== undefined) : headers[0];
    if (key) {
      const values = [...new Set(headers.map((header) => getPath(header, key)).filter((value) => value !== undefined).map(String))];
      if (values.length > 1) throw new Error(fill(spec.distinct!.message, { values: values.join(", ") }, {}));
      if (!first) throw new Error(spec.identify.message);
    }
    for (const [field, value] of Object.entries(first ?? {})) data[field] = value;
  }

  const records = new Map<string, Map<string, Data>>();
  for (const page of pages) {
    const rule = spec.pages.find((candidate) => findLine(page.lines, new RegExp(candidate.title)) >= 0);
    if (!rule) {
      // A page that is not one the layout reads is reported, unless the layout says it is knowingly left out.
      const ignored = (spec.ignorePages ?? []).some((pattern) => findLine(page.lines, new RegExp(pattern)) >= 0);
      if (page.lines.length && !ignored) warnings.push(`Page ${page.page} matched none of the layout's pages and was not read.`);
      continue;
    }
    const ctx: Ctx = { page: page.page, warnings, mode: "set" };
    if (!rule.record) {
      for (const reader of rule.readers) runReader(reader, page.lines, data, ctx);
      continue;
    }
    const scratch: Data = {};
    for (const reader of rule.readers) runReader(reader, page.lines, scratch, { ...ctx, mode: "first" });
    let key = getPath(scratch, rule.record.key);
    if (key === undefined && rule.record.keyFromTitle) {
      const title = page.lines.map(lineText).find((text) => new RegExp(rule.record!.keyFromTitle!).test(text));
      const found = title ? new RegExp(rule.record.keyFromTitle).exec(title)?.[1] : undefined;
      key = toNumber(found) ?? found;
      if (key !== undefined) setPath(scratch, rule.record.key, key);
    }
    const byKey = records.get(rule.record.list) ?? new Map<string, Data>();
    records.set(rule.record.list, byKey);
    const existing = key === undefined ? undefined : byKey.get(String(key));
    if (!existing) {
      if (key === undefined || !hasAll(scratch, rule.record.require)) {
        warnings.push(`Page ${page.page}: ${rule.record.name ?? "a record"} page without ${[rule.record.key, ...(rule.record.require ?? [])].join(" or ")} was skipped.`);
        continue;
      }
      byKey.set(String(key), scratch);
      listAt(data, rule.record.list).push(scratch);
      continue;
    }
    // A continuation page: fill fields still missing, add its rows to the lists.
    for (const [field, value] of Object.entries(scratch)) {
      if (Array.isArray(value) && Array.isArray(existing[field])) (existing[field] as unknown[]).push(...value);
      else if (existing[field] === undefined) existing[field] = value;
    }
  }
  for (const rule of spec.pages) {
    if (!rule.record?.sortBy) continue;
    const list = getPath(data, rule.record.list);
    const by = rule.record.sortBy;
    if (Array.isArray(list)) (list as Data[]).sort((a, b) => Number(a[by]) - Number(b[by]));
  }

  for (const step of spec.derive ?? []) {
    for (const scope of scopes(data, step.each)) {
      if ("sum" in step) {
        const total = select(scope, step.sum).reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0);
        setPath(scope, step.set, step.round === undefined ? total : round(total, step.round));
      } else {
        const from = getPath(scope, step.map.from);
        setPath(scope, step.set, step.map.values[String(from)] ?? step.map.default);
      }
    }
  }
  for (const check of spec.checks ?? []) runCheck(check, data, data, warnings);
  return { data, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// Operations

const MAX_BYTES = 10 * 1024 * 1024;

async function readPdf(path: string): Promise<{ bytes: Buffer; pages: PdfPageLines[] }> {
  const { readFile, stat } = await import("node:fs/promises");
  const size = (await stat(path)).size;
  if (size > MAX_BYTES) throw new Error(`The file is ${size} bytes; the limit for a form is ${MAX_BYTES}.`);
  const bytes = await readFile(path);
  return { bytes, pages: await readPdfLines(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)) };
}

async function sha256(bytes: Buffer): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

/** Read a PDF with a layout spec: the result before any form-specific schema is applied. */
export async function readLayoutFile(path: string, spec: LayoutSpec) {
  const { bytes, pages } = await readPdf(path);
  const { data, warnings } = readLayoutForm(pages, spec);
  return { path, sha256: await sha256(bytes), pages: pages.length, data, warnings };
}

export const documentLayoutTool = defineFinanceTool({
  name: "document.layout",
  title: "Show a PDF's words with their positions",
  description: "Return each page of a text PDF as lines of words with x positions (points from the left), for writing a layout spec for document.read_layout. Angled text such as watermarks is left out. Scans have no words; use document.ocr for those.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ path: z.string().min(1), pages: z.array(z.number().int().positive()).optional() }),
  outputSchema: z.object({
    path: z.string(),
    pages: z.array(z.object({ page: z.number().int(), lines: z.array(z.object({ y: z.number(), words: z.array(z.object({ text: z.string(), x: z.number() })) })) })),
  }),
  async run(input) {
    const { pages } = await readPdf(input.path);
    const wanted = input.pages ? new Set(input.pages) : undefined;
    return {
      path: input.path,
      pages: pages.filter((page) => !wanted || wanted.has(page.page)).map((page) => ({
        page: page.page,
        lines: page.lines.map((line) => ({ y: Math.round(line.y), words: line.words.map((word) => ({ text: word.text, x: Math.round(word.x0) })) })),
      })),
    };
  },
});

export const documentReadLayoutTool = defineFinanceTool({
  name: "document.read_layout",
  title: "Read a fixed-layout form with a spec",
  description: "Read a text PDF form (a customs declaration, a printed statement, a government return) by position, following a layout spec given as data: which pages hold which part, where values sit under labels or column headings, how repeated rows and blocks start, derived totals and the checks the totals must pass. Returns the data and every failed check as a warning. Use document.layout to see a form's words and positions when writing a spec.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ path: z.string().min(1), spec: layoutSpecSchema }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    pages: z.number().int().nonnegative(),
    data: z.record(z.string(), z.unknown()),
    warnings: z.array(z.string()),
  }),
  async run(input) {
    return readLayoutFile(input.path, input.spec);
  },
});

export const layoutFormOperations: FinanceTool[] = [documentLayoutTool, documentReadLayoutTool];
