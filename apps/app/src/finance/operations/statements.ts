import { z } from "zod";
import { sha256 } from "../hash";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

/* ---------- Input shapes ---------- */

const valueSchema = z.union([z.number(), z.string(), z.null()]);

const rowSchema = z.object({
  label: z.string(),
  /** One value per column. Numbers are formatted; text is printed as given. */
  values: z.array(valueSchema).default([]),
  style: z.enum(["normal", "heading", "subtotal", "total"]).default("normal"),
  indent: z.number().int().min(0).max(6).default(0),
});

const statementSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  /** Titles of the value columns (the label column has no title). */
  columns: z.array(z.string()).min(1).max(8),
  rows: z.array(rowSchema).min(1),
  notes: z.string().optional(),
  /** Excel only: the sheet's name when the title will not do (31 characters, none of [ ] : * ? / \). */
  sheetName: z.string().min(1).optional(),
});

/** The `data` of a finance.quickbooks.* report tool, passed through untouched. */
const quickBooksStatementSchema = z.object({
  title: z.string().min(1).optional(),
  quickbooks: z.unknown(),
  notes: z.string().optional(),
  sheetName: z.string().min(1).optional(),
});

export type StatementRow = z.infer<typeof rowSchema>;
export type Statement = z.infer<typeof statementSchema>;

/* ---------- QuickBooks report -> statement ---------- */

type QbCol = { value?: unknown };
type QbRow = {
  type?: string;
  group?: string;
  Header?: { ColData?: QbCol[] };
  Summary?: { ColData?: QbCol[] };
  ColData?: QbCol[];
  Rows?: { Row?: QbRow[] };
};
type QbReport = {
  Header?: { ReportName?: string; StartPeriod?: string; EndPeriod?: string; ReportBasis?: string; Currency?: string };
  Columns?: { Column?: Array<{ ColTitle?: string }> };
  Rows?: { Row?: QbRow[] };
};

/** "1,234.50" -> 1234.5, "-5" -> -5, "(5.00)" -> -5, "" -> null; anything else stays text. */
export function parseReportValue(raw: unknown): number | string | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text === "") return null;
  const negative = /^\(.*\)$/.test(text);
  const digits = text.replace(/^\(|\)$/g, "").replace(/,/g, "");
  if (/^-?\d+(\.\d+)?$/.test(digits)) return (negative ? -1 : 1) * Number(digits);
  return text;
}

/** Flatten a QuickBooks report (sections, data rows, summaries) into statement rows. Rejects a shape it does not recognise. */
export function quickBooksReportToStatement(report: unknown, title?: string, notes?: string): Statement {
  const qb = report as QbReport;
  const columnList = qb?.Columns?.Column;
  const topRows = qb?.Rows?.Row;
  if (!Array.isArray(columnList) || columnList.length < 2 || !Array.isArray(topRows)) {
    throw new Error("This is not a QuickBooks report: it needs Columns.Column (a label column and at least one value column) and Rows.Row.");
  }
  const columns = columnList.slice(1).map((column) => column.ColTitle || "Amount");
  const rows: StatementRow[] = [];

  const valuesOf = (data: QbCol[] | undefined, label: string): Array<number | string | null> => {
    const rest = (data ?? []).slice(1).map((cell) => parseReportValue(cell.value));
    if (rest.length !== columns.length) {
      throw new Error(`QuickBooks report row "${label}" has ${rest.length} values but the report has ${columns.length} value columns.`);
    }
    return rest;
  };
  const labelOf = (data: QbCol[] | undefined) => String(data?.[0]?.value ?? "");

  const walk = (list: QbRow[], depth: number) => {
    for (const row of list) {
      if (row.Rows || row.Header || row.Summary) {
        if (row.Header?.ColData) {
          const label = labelOf(row.Header.ColData);
          const hasValues = row.Header.ColData.slice(1).some((cell) => String(cell.value ?? "") !== "");
          rows.push({ label, values: hasValues ? valuesOf(row.Header.ColData, label) : [], style: "heading", indent: Math.min(depth, 6) });
        }
        if (row.Rows?.Row) walk(row.Rows.Row, depth + 1);
        if (row.Summary?.ColData) {
          // A section's own total gets a single rule; a header-less grand total (Net Income) gets a double rule.
          const label = labelOf(row.Summary.ColData);
          rows.push({ label, values: valuesOf(row.Summary.ColData, label), style: row.Header ? "subtotal" : "total", indent: Math.min(row.Header ? depth : Math.max(depth - 1, 0), 6) });
        }
      } else if (row.ColData) {
        const label = labelOf(row.ColData);
        rows.push({ label, values: valuesOf(row.ColData, label), style: "normal", indent: Math.min(depth, 6) });
      }
    }
  };
  walk(topRows, 0);
  if (rows.length === 0) throw new Error("The QuickBooks report has no rows.");

  const header = qb.Header ?? {};
  const period = header.StartPeriod && header.EndPeriod
    ? `${header.StartPeriod} to ${header.EndPeriod}`
    : header.EndPeriod ? `As of ${header.EndPeriod}` : "";
  const subtitle = [period, header.ReportBasis ? `${header.ReportBasis} basis` : "", header.Currency ?? ""].filter(Boolean).join(" | ");
  return {
    title: title ?? header.ReportName ?? "QuickBooks report",
    ...(subtitle ? { subtitle } : {}),
    columns,
    rows,
    ...(notes ? { notes } : {}),
  };
}

/* ---------- Number and text formatting ---------- */

/** 1234.5 -> "1,234.50"; -5 -> "(5.00)". */
export function formatAmount(value: number): string {
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 && Number(text.replace(/,/g, "")) !== 0 ? `(${text})` : text;
}

/* ---------- PDF ---------- */

const MARGIN = 48;
const LINE = 13;
const A4 = { w: 595.28, h: 841.89 };

type Font = { widthOfTextAtSize(text: string, size: number): number; getCharacterSet(): number[] };

function wrap(text: string, font: Font, size: number, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  const fit = (candidate: string) => font.widthOfTextAtSize(candidate, size) <= width;
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (fit(candidate)) { current = candidate; continue; }
    if (current) lines.push(current);
    // A single word wider than the column is broken by characters, never cut off.
    let rest = word;
    while (!fit(rest) && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && !fit(rest.slice(0, cut))) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  lines.push(current);
  return lines;
}

type Laid = { label: string[]; row: StatementRow; span: boolean; height: number };

export const reportStatementsTool = defineFinanceTool({
  name: "report.statements",
  title: "Build a formatted financial statement pack (Excel or PDF)",
  description:
    "Build a formatted financial pack as an Excel workbook (the default; real numbers with an accounting format, one sheet per statement, a cover sheet) or a PDF (cover, contents, page numbers). Statements are trial balance, P&L, balance sheet, cash flow or any table, with right-aligned amounts, negatives in brackets and subtotal and total rules. Each statement is either explicit rows or a QuickBooks report passed through as `quickbooks` (the data of a finance.quickbooks.* report tool). The format follows the file extension (.xlsx or .pdf) unless `format` is given; a mismatch is an error. PDF rejects text its font cannot print; Excel has no such limit. Excel sheet names that are too long, duplicated or contain forbidden characters are rejected, never rewritten.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    path: z.string().min(1),
    format: z.enum(["xlsx", "pdf"]).optional(),
    title: z.string().min(1),
    entity: z.string().min(1),
    /** e.g. "February 2026" */
    period: z.string().min(1),
    basis: z.string().optional(),
    preparedBy: z.string().optional(),
    /** Defaults to today. */
    preparedOn: z.string().optional(),
    notes: z.string().optional(),
    statements: z.array(z.union([statementSchema, quickBooksStatementSchema])).min(1).max(40),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    format: z.enum(["xlsx", "pdf"]),
    /** PDF only. */
    pages: z.number().int().positive().optional(),
    /** PDF only. */
    statements: z.array(z.object({ title: z.string(), rows: z.number().int(), firstPage: z.number().int() })).optional(),
    /** Excel only: every sheet written, the cover first. */
    sheets: z.array(z.object({ name: z.string(), rows: z.number().int() })).optional(),
  }),
  async run(input) {
    const statements: Array<Statement & { sheetName?: string }> = input.statements.map((entry) =>
      "quickbooks" in entry
        ? { ...quickBooksReportToStatement(entry.quickbooks, entry.title, entry.notes), ...(entry.sheetName ? { sheetName: entry.sheetName } : {}) }
        : entry,
    );
    const lowerPath = input.path.toLowerCase();
    const extension = lowerPath.endsWith(".xlsx") ? "xlsx" : lowerPath.endsWith(".pdf") ? "pdf" : null;
    const format = input.format ?? extension ?? "xlsx";
    if (extension && extension !== format) {
      throw new Error(`The path ends in .${extension} but the format is ${format}. Make them agree.`);
    }
    if (!extension) throw new Error("The path must end in .xlsx or .pdf.");
    for (const statement of statements) {
      for (const row of statement.rows) {
        if (row.values.length > statement.columns.length) {
          throw new Error(`Statement "${statement.title}", row "${row.label}" has ${row.values.length} values but the statement has ${statement.columns.length} columns.`);
        }
      }
    }

    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const preparedOnText = input.preparedOn ?? new Date().toISOString().slice(0, 10);

    if (format === "xlsx") {
      const { buildStatementsWorkbook } = await import("./statements-xlsx");
      const built = await buildStatementsWorkbook(
        { title: input.title, entity: input.entity, period: input.period, basis: input.basis, preparedBy: input.preparedBy, preparedOn: preparedOnText, notes: input.notes },
        statements,
      );
      await mkdir(dirname(input.path), { recursive: true });
      await writeFile(input.path, built.bytes);
      return { path: input.path, format: "xlsx" as const, sha256: await sha256(Array.from(built.bytes)), bytes: built.bytes.byteLength, sheets: built.sheets };
    }

    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

    // Reject, with the exact character, any text the font cannot print.
    const printable = new Set(regular.getCharacterSet());
    const check = (text: string, where: string) => {
      for (const char of text) {
        const code = char.codePointAt(0) as number;
        if (!printable.has(code)) {
          throw new Error(`${where} contains "${char === "\n" ? "\\n" : char}" (U+${code.toString(16).toUpperCase().padStart(4, "0")}), which the PDF font cannot print. Replace it in the source text.`);
        }
      }
    };
    check(input.title, "The pack title");
    check(input.entity, "The entity");
    check(input.period, "The period");
    for (const [name, value] of [["basis", input.basis], ["preparedBy", input.preparedBy], ["preparedOn", input.preparedOn], ["notes", input.notes]] as const) {
      if (value) check(value, `The ${name}`);
    }
    for (const statement of statements) {
      check(statement.title, `Statement title "${statement.title}"`);
      if (statement.subtitle) check(statement.subtitle, `The subtitle of "${statement.title}"`);
      if (statement.notes) check(statement.notes, `The notes of "${statement.title}"`);
      for (const column of statement.columns) check(column, `A column title in "${statement.title}"`);
      for (const row of statement.rows) {
        check(row.label, `A row label in "${statement.title}"`);
        for (const value of row.values) if (typeof value === "string") check(value, `A value in "${statement.title}", row "${row.label}"`);
      }
    }

    const preparedOn = preparedOnText;
    const ink = rgb(0.08, 0.1, 0.16);
    const grey = rgb(0.4, 0.43, 0.5);
    const rule = rgb(0.55, 0.58, 0.65);

    /* Layout pass: paginate every statement first, so the contents page can carry real page numbers. */
    type Section = { statement: Statement; landscape: boolean; pages: Laid[][]; labelWidth: number; valueWidth: number; firstPage: number };
    const sections: Section[] = [];
    let nextPage = 3; // 1 = cover, 2 = contents
    for (const statement of statements) {
      const landscape = statement.columns.length > 3;
      const pageW = landscape ? A4.h : A4.w;
      const pageH = landscape ? A4.w : A4.h;
      const usable = pageW - MARGIN * 2;
      const valueWidth = Math.min(92, Math.floor((usable * 0.62) / statement.columns.length));
      const labelWidth = usable - valueWidth * statement.columns.length - 8;
      const laid: Laid[] = statement.rows.map((row) => {
        const size = 9;
        const lines = wrap(row.label, row.style === "normal" ? regular : bold, size, labelWidth - row.indent * 10);
        return { label: lines, row, span: false, height: lines.length * LINE + (row.style === "heading" ? 5 : row.style === "total" ? 5 : 0) };
      });
      if (statement.notes) {
        const lines = wrap(statement.notes, regular, 8.5, usable);
        laid.push({ label: ["Notes", ...lines], row: { label: "Notes", values: [], style: "normal", indent: 0 }, span: true, height: (lines.length + 1) * LINE + 12 });
      }
      const capacity = pageH - MARGIN - 76 - 22 - 44; // title block, column header, footer
      const pages: Laid[][] = [[]];
      let used = 0;
      for (const item of laid) {
        if (used + item.height > capacity && pages[pages.length - 1]!.length > 0) { pages.push([]); used = 0; }
        pages[pages.length - 1]!.push(item);
        used += item.height;
      }
      sections.push({ statement, landscape, pages, labelWidth, valueWidth, firstPage: nextPage });
      nextPage += pages.length;
    }
    const totalPages = nextPage - 1;

    /* Draw pass. */
    const drawn: Array<{ page: ReturnType<typeof pdf.addPage>; width: number }> = [];
    const newPage = (landscape = false) => {
      const page = landscape ? pdf.addPage([A4.h, A4.w]) : pdf.addPage([A4.w, A4.h]);
      drawn.push({ page, width: page.getWidth() });
      return page;
    };

    const cover = newPage();
    cover.drawText(input.title, { x: MARGIN, y: A4.h - 230, size: 24, font: bold, color: ink, maxWidth: A4.w - MARGIN * 2, lineHeight: 28 });
    const coverLines: Array<[string, string]> = [
      ["Entity", input.entity],
      ["Period", input.period],
      ...(input.basis ? [["Basis", input.basis] as [string, string]] : []),
      ...(input.preparedBy ? [["Prepared by", input.preparedBy] as [string, string]] : []),
      ["Prepared on", preparedOn],
    ];
    let cy = A4.h - 300;
    for (const [label, value] of coverLines) {
      cover.drawText(label, { x: MARGIN, y: cy, size: 10, font: regular, color: grey });
      cover.drawText(value, { x: MARGIN + 100, y: cy, size: 10, font: bold, color: ink });
      cy -= 20;
    }
    if (input.notes) {
      cy -= 12;
      for (const line of wrap(input.notes, regular, 9, A4.w - MARGIN * 2)) {
        cover.drawText(line, { x: MARGIN, y: cy, size: 9, font: regular, color: grey });
        cy -= LINE;
      }
    }

    const contents = newPage();
    contents.drawText("Contents", { x: MARGIN, y: A4.h - MARGIN - 20, size: 16, font: bold, color: ink });
    let ty = A4.h - MARGIN - 56;
    for (const section of sections) {
      contents.drawText(section.statement.title, { x: MARGIN, y: ty, size: 10, font: regular, color: ink });
      const pageText = String(section.firstPage);
      contents.drawText(pageText, { x: A4.w - MARGIN - bold.widthOfTextAtSize(pageText, 10), y: ty, size: 10, font: bold, color: ink });
      ty -= 20;
    }

    for (const section of sections) {
      const { statement, landscape, labelWidth, valueWidth } = section;
      const width = landscape ? A4.h : A4.w;
      const height = landscape ? A4.w : A4.h;
      section.pages.forEach((items, pageIndex) => {
        const page = newPage(landscape);
        let y = height - MARGIN - 8;
        page.drawText(pageIndex === 0 ? statement.title : `${statement.title} (continued)`, { x: MARGIN, y, size: 14, font: bold, color: ink });
        y -= 16;
        page.drawText(input.entity, { x: MARGIN, y, size: 9, font: regular, color: grey });
        y -= 13;
        if (statement.subtitle) page.drawText(statement.subtitle, { x: MARGIN, y, size: 9, font: regular, color: grey });
        y -= 24;
        // Column header, repeated on every page.
        statement.columns.forEach((column, index) => {
          const right = width - MARGIN - (statement.columns.length - 1 - index) * valueWidth;
          page.drawText(column, { x: right - bold.widthOfTextAtSize(column, 9), y, size: 9, font: bold, color: ink });
        });
        page.drawLine({ start: { x: MARGIN, y: y - 5 }, end: { x: width - MARGIN, y: y - 5 }, thickness: 0.8, color: ink });
        y -= 22;
        for (const item of items) {
          const { row } = item;
          const font = row.style === "normal" || item.span ? regular : bold;
          if (row.style === "heading") y -= 5;
          const top = y;
          item.label.forEach((line, lineIndex) => {
            const isNoteTitle = item.span && lineIndex === 0;
            page.drawText(line, {
              x: MARGIN + (item.span ? 0 : row.indent * 10),
              y: top - lineIndex * LINE,
              size: item.span ? 8.5 : 9,
              font: isNoteTitle ? bold : font,
              color: item.span && !isNoteTitle ? grey : ink,
            });
          });
          row.values.forEach((value, index) => {
            if (value === null || value === undefined || value === "") return;
            const text = typeof value === "number" ? formatAmount(value) : value;
            const right = width - MARGIN - (statement.columns.length - 1 - index) * valueWidth;
            page.drawText(text, { x: right - font.widthOfTextAtSize(text, 9), y: top, size: 9, font, color: ink });
          });
          if ((row.style === "subtotal" || row.style === "total") && row.values.length > 0) {
            const startX = width - MARGIN - statement.columns.length * valueWidth + 8;
            page.drawLine({ start: { x: startX, y: top + 10 }, end: { x: width - MARGIN, y: top + 10 }, thickness: 0.5, color: rule });
            if (row.style === "total") {
              page.drawLine({ start: { x: startX, y: top - 3 }, end: { x: width - MARGIN, y: top - 3 }, thickness: 0.5, color: rule });
              page.drawLine({ start: { x: startX, y: top - 5 }, end: { x: width - MARGIN, y: top - 5 }, thickness: 0.5, color: rule });
            }
          }
          y -= item.height;
        }
      });
    }

    // Footers last, so "Page n of N" is exact.
    const footerLeft = `${input.entity} | ${input.period}${input.preparedBy ? ` | Prepared by ${input.preparedBy}` : ""}`;
    drawn.forEach(({ page, width }, index) => {
      if (index === 0) return; // no footer on the cover
      page.drawLine({ start: { x: MARGIN, y: 40 }, end: { x: width - MARGIN, y: 40 }, thickness: 0.4, color: rule });
      page.drawText(footerLeft, { x: MARGIN, y: 26, size: 8, font: regular, color: grey });
      const text = `Page ${index + 1} of ${totalPages}`;
      page.drawText(text, { x: width - MARGIN - regular.widthOfTextAtSize(text, 8), y: 26, size: 8, font: regular, color: grey });
    });

    pdf.setTitle(input.title);
    pdf.setSubject(`${input.entity} - ${input.period}`);
    const encoded = await pdf.save();
    await mkdir(dirname(input.path), { recursive: true });
    await writeFile(input.path, encoded);
    return {
      path: input.path,
      format: "pdf" as const,
      sha256: await sha256(Array.from(encoded)),
      bytes: encoded.byteLength,
      pages: totalPages,
      statements: sections.map((section) => ({ title: section.statement.title, rows: section.statement.rows.length, firstPage: section.firstPage })),
    };
  },
});

export const statementOperations: FinanceTool[] = [reportStatementsTool];
