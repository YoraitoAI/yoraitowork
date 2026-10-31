import {
  openXlsxWorkbook,
  type XlsxCell,
} from "@openwork/workbook";

import {
  DEFAULT_BANK_REC_SETTINGS,
  type BankRecSettings,
  type BankRecTxn,
  type ColumnMapping,
  type ParsedStatement,
  type ParsedTable,
} from "./types";

const DATE_ALIASES = ["date", "transaction date", "value date", "posting date", "txn date", "book date"];
const DESCRIPTION_ALIASES = [
  "description", "narration", "particulars", "details", "memo", "transaction details",
  "transaction", "narrative", "payee", "name",
];
const DEBIT_ALIASES = ["debit", "withdrawal", "withdrawal amt", "withdrawals", "paid out", "money out", "dr"];
const CREDIT_ALIASES = ["credit", "deposit", "deposit amt", "deposits", "paid in", "money in", "cr"];
const AMOUNT_ALIASES = ["amount", "transaction amount", "value", "amt", "net amount"];
const REFERENCE_ALIASES = ["reference", "ref", "cheque", "cheque no", "chq", "chq no", "transaction id", "utr", "txn id"];
const ACCOUNT_ALIASES = ["account", "account code", "ledger", "gl account", "account name", "code"];

export function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findColumn(headers: string[], aliases: string[]): number | null {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const index = normalized.indexOf(alias);
    if (index >= 0) return index;
  }
  for (const alias of aliases) {
    const index = normalized.findIndex((header) => {
      const words = header.split(" ");
      return (
        header === alias ||
        words.includes(alias) ||
        header.startsWith(`${alias} `) ||
        header.endsWith(` ${alias}`)
      );
    });
    if (index >= 0) return index;
  }
  return null;
}

export function mapStatementColumns(kind: "bank" | "ledger", headers: string[]): ColumnMapping {
  return {
    date: findColumn(headers, DATE_ALIASES) ?? 0,
    description: findColumn(headers, DESCRIPTION_ALIASES) ?? 1,
    amount: findColumn(headers, AMOUNT_ALIASES),
    debit: findColumn(headers, DEBIT_ALIASES),
    credit: findColumn(headers, CREDIT_ALIASES),
    reference: findColumn(headers, REFERENCE_ALIASES),
    account: kind === "ledger" ? findColumn(headers, ACCOUNT_ALIASES) : null,
  };
}

/** RFC-4180-ish CSV/TSV parser: quotes, escaped quotes, CRLF, blank lines. */
export function parseDelimited(input: string, delimiter?: string, headerRow = 0, preserveEmptyRows = false): ParsedTable {
  const text = input.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const chosen =
    delimiter ??
    (firstLine.includes("\t") ? "\t" : firstLine.split(";").length > firstLine.split(",").length ? ";" : ",");

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === chosen) {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n") {
      row.push(field);
      if (preserveEmptyRows || row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      field = "";
      continue;
    }
    if (char === "\r") continue;
    field += char;
  }
  row.push(field);
  if (preserveEmptyRows || row.some((cell) => cell.trim() !== "")) rows.push(row);

  if (rows.length === 0) return { headers: [], rows: [] };
  const headerIndex = Number.isInteger(headerRow) && headerRow >= 0 ? Math.min(headerRow, rows.length - 1) : 0;
  const headers = rows[headerIndex] ?? [];
  return {
    headers: headers.map((header) => header.trim()),
    rows: rows.slice(headerIndex + 1).map((line) => line.map((cell) => cell.trim())),
  };
}

function columnLetters(index: number): string {
  let value = index;
  let letters = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

function cellText(cell: XlsxCell | undefined): string {
  if (!cell) return "";
  if (cell.displayedValue !== undefined) return String(cell.displayedValue);
  if (cell.rawValue !== undefined) return String(cell.rawValue);
  return cell.formula ? `=${cell.formula}` : "";
}

/** Read the first worksheet as a table. Numbers/dates use the displayed value. */
export async function parseXlsx(bytes: Uint8Array): Promise<ParsedTable> {
  const workbook = await openXlsxWorkbook(bytes);
  const sheet = workbook.sheets[0];
  if (!sheet) return { headers: [], rows: [] };
  const data = await workbook.readSheet(sheet);
  const byRef = new Map(data.cells.map((cell) => [cell.reference, cell]));
  const rows: string[][] = [];
  for (let row = data.firstRow; row <= data.lastRow; row += 1) {
    const values: string[] = [];
    for (let column = data.firstColumn; column <= data.lastColumn; column += 1) {
      values.push(cellText(byRef.get(`${columnLetters(column)}${row}`)));
    }
    if (values.some((value) => value.trim() !== "")) rows.push(values);
  }
  if (rows.length === 0) return { headers: [], rows: [] };
  const [headers, ...body] = rows;
  return { headers: headers.map((header) => header.trim()), rows: body };
}

export function stripCurrency(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[₹$€£¥]/g, "")
    .replace(/\b(?:INR|USD|EUR|GBP|AED)\b/gi, "")
    .replace(/,/g, "")
    .replace(/\s/g, "")
    .trim();
}

export function parseAmount(value: string | undefined): number | null {
  if (!value) return null;
  const raw = stripCurrency(value);
  if (!raw || raw === "-" || raw === "—") return null;
  const negative = /^\(.*\)$/.test(raw) || /-$/.test(raw);
  const cleaned = raw.replace(/[()]/g, "").replace(/-$/, "").replace(/^(cr|dr)/i, "");
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return negative ? -parsed : parsed;
}

function two(value: number): string {
  return value.toString().padStart(2, "0");
}

export type DateFormat = "auto" | "DMY" | "MDY";

function buildIso(year: number, month: number, day: number): string | null {
  const test = new Date(Date.UTC(year, month - 1, day));
  if (
    test.getUTCFullYear() !== year ||
    test.getUTCMonth() !== month - 1 ||
    test.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${two(month)}-${two(day)}`;
}

export function parseDate(value: string | undefined, format: DateFormat = "auto"): string | null {
  if (!value) return null;
  const text = value.trim();
  if (!text) return null;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (iso) return buildIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(text);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]);
    const mode = format === "auto" ? (first > 12 ? "DMY" : second > 12 ? "MDY" : "DMY") : format;
    return mode === "DMY" ? buildIso(year, second, first) : buildIso(year, first, second);
  }

  const named = /^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s](\d{2,4})$/.exec(text);
  if (named) {
    const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(
      named[2]!.slice(0, 3).toLowerCase(),
    ) + 1;
    const year = Number(named[3]!.length === 2 ? `20${named[3]}` : named[3]);
    if (month > 0) return buildIso(year, month, Number(named[1]));
  }

  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    const date = new Date(parsed);
    return buildIso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  return null;
}

export function parseStatement(
  kind: "bank" | "ledger",
  table: ParsedTable,
  settings: BankRecSettings = DEFAULT_BANK_REC_SETTINGS,
): ParsedStatement {
  const mapping = mapStatementColumns(kind, table.headers);
  const warnings: string[] = [];
  const rows: BankRecTxn[] = [];

  table.rows.forEach((raw, index) => {
    const date = parseDate(raw[mapping.date], settings.dateFormat);
    const description = raw[mapping.description] ?? "";
    const reference = mapping.reference !== null ? raw[mapping.reference] ?? "" : "";
    const account = mapping.account !== null ? raw[mapping.account] ?? "" : "";

    let amount: number | null = null;
    if (mapping.debit !== null || mapping.credit !== null) {
      const debit = mapping.debit !== null ? parseAmount(raw[mapping.debit]) ?? 0 : 0;
      const credit = mapping.credit !== null ? parseAmount(raw[mapping.credit]) ?? 0 : 0;
      amount = kind === "bank" ? credit - debit : debit - credit;
    } else if (mapping.amount !== null) {
      amount = parseAmount(raw[mapping.amount]);
    }

    if (!date || amount === null) {
      warnings.push(`Row ${index + 2} skipped: ${!date ? "unreadable date" : "unreadable amount"}.`);
      return;
    }

    rows.push({
      id: `${kind}_${index + 1}`,
      date,
      description,
      amount,
      reference,
      account,
      raw,
    });
  });

  if (rows.length === 0) warnings.push("No usable rows. Check the header mapping and date/amount format.");
  return { kind, rows, mapping, warnings };
}
