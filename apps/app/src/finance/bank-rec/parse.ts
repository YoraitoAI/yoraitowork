/**
 * LEGACY HELPER, NOT THE DATA PATH. This is the Bank reconciliation screen's own statement reader: heading aliases,
 * one-typo matching, balance-line wording. It is a set of heuristics tuned to the statements that screen was built
 * on, and it stays scoped to that screen. The flow and data operations (table.read, data.ingest, data.parquet) do
 * not guess: the agent inspects the file and names the sheet and heading row. Do not add aliases or detection
 * here, and do not import it from the data path. See docs/yoraito/LEGACY-HEURISTICS.md.
 */
import {
  openXlsxWorkbook,
  type XlsxCell,
} from "@openwork/workbook";

import { parseDelimited as splitTable, splitDelimited } from "../data/delimited";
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

const BALANCE_ALIASES = ["balance", "closing balance", "running balance", "available balance"];

/** True when a row reads like column headings: it has a date column and a money column (debit, credit or amount). */
function looksLikeHeader(row: string[]): boolean {
  const cells = row.map(normalizeHeader).filter(Boolean);
  const has = (aliases: string[]) => cells.some((cell) => aliases.includes(cell));
  return has(DATE_ALIASES) && (has(DEBIT_ALIASES) || has(CREDIT_ALIASES) || has(AMOUNT_ALIASES) || has(BALANCE_ALIASES));
}

/**
 * Index of the heading row in a sheet. Bank exports usually start with title lines ("Bank Statement - <bank>",
 * account number, period), so row 0 is often not the header; a parser that always used row 0 found no
 * transactions at all. Row 0 wins when it already looks like headings, and when no row does the answer is 0,
 * so files that parsed before parse the same way.
 */
export function detectHeaderRow(rows: string[][], maxScan = 100): number {
  if (rows[0] && looksLikeHeader(rows[0])) return 0;
  const found = rows.slice(0, maxScan).findIndex(looksLikeHeader);
  return found === -1 ? 0 : found;
}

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
  // Last resort: a heading one typo away from an alias ("Withdrawl" for "Withdrawal"). Only for aliases of six or more
  // letters, so short ones like "dr", "cr" and "ref" never match by accident, and only a single-edit difference.
  for (const alias of aliases) {
    if (alias.length < 6) continue;
    const index = normalized.findIndex((header) => withinOneEdit(header, alias) || header.split(" ").some((word) => word.length >= 6 && withinOneEdit(word, alias)));
    if (index >= 0) return index;
  }
  return null;
}

/** True when the two strings differ by exactly one inserted, deleted or changed letter. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(i + 1) === shorter.slice(i);
}

/**
 * Opening, closing and brought-forward lines carry a balance, not a movement. A bank export lists them as rows with
 * a date and no debit or credit, so they were read as transactions of 0 and showed up as two false "unmatched"
 * exceptions on every reconciliation. Only a line with a zero or blank movement is ignored, so a real transaction
 * that happens to be described "Opening balance transfer" still counts.
 */
/**
 * A balance line is not a transaction. Two signals, either is enough, and both need a zero or blank movement so a real
 * transaction is never dropped:
 *  - structural, in any language: the row carries a running balance but moves nothing (an opening, closing or
 *    brought-forward line always looks like this);
 *  - wording, for statements without a balance column: the description names an opening/closing/carried line.
 */
function isBalanceLine(amount: number | null, description: string, balanceCell: string | undefined, decimal: "." | "," = "."): boolean {
  const noMovement = amount === 0;
  if (noMovement && balanceCell !== undefined && parseAmount(balanceCell, decimal) !== null) return true;
  return (amount === null || amount === 0) && BALANCE_LINE.test(normalizeHeader(description));
}

const BALANCE_LINE = /^(opening|closing|brought forward|carried forward|balance b f|balance c f|b f|c f)\b|\b(opening|closing) balance\b/;

export function mapStatementColumns(kind: "bank" | "ledger", headers: string[]): ColumnMapping {
  return {
    date: findColumn(headers, DATE_ALIASES) ?? 0,
    description: findColumn(headers, DESCRIPTION_ALIASES) ?? 1,
    amount: findColumn(headers, AMOUNT_ALIASES),
    debit: findColumn(headers, DEBIT_ALIASES),
    credit: findColumn(headers, CREDIT_ALIASES),
    reference: findColumn(headers, REFERENCE_ALIASES),
    account: kind === "ledger" ? findColumn(headers, ACCOUNT_ALIASES) : null,
    balance: findColumn(headers, BALANCE_ALIASES),
  };
}

/**
 * CSV/TSV for the bank reconciliation screen: with no heading row given, it finds the row by bank vocabulary. The data
 * operations use `data/delimited` instead, which never guesses.
 */
export function parseDelimited(input: string, delimiter?: string, headerRow?: number, preserveEmptyRows = false): ParsedTable {
  if (headerRow !== undefined) return splitTable(input, delimiter, headerRow, preserveEmptyRows);
  const rows = splitDelimited(input, delimiter, preserveEmptyRows);
  if (rows.length === 0) return { headers: [], rows: [] };
  const headerIndex = detectHeaderRow(rows);
  return {
    headers: (rows[headerIndex] ?? []).map((header) => header.trim()),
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
  const headerIndex = detectHeaderRow(rows);
  const headers = rows[headerIndex]!;
  return { headers: headers.map((header) => header.trim()), rows: rows.slice(headerIndex + 1) };
}

/** Currency marks and thousands separators removed. `decimal` is the decimal mark of the file; the other of "." and "," groups thousands. */
export function stripCurrency(value: string, decimal: "." | "," = "."): string {
  const grouping = decimal === "." ? /,/g : /\./g;
  const stripped = value
    .replace(/ /g, " ")
    .replace(/[\p{Sc}]/gu, "")
    .replace(/\b[A-Za-z]{3}\b/g, "") // an ISO currency code (USD, eur) next to the number
    .replace(grouping, "")
    .replace(/\s/g, "")
    .trim();
  return decimal === "." ? stripped : stripped.replace(",", ".");
}

export function parseAmount(value: string | undefined, decimal: "." | "," = "."): number | null {
  if (!value) return null;
  const raw = stripCurrency(value, decimal);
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

const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/;

/** True when a numeric date reads as both day-first and month-first, and the two readings differ (01/02/2026). */
export function isAmbiguousDate(value: string | undefined): boolean {
  const m = value ? NUMERIC_DATE.exec(value.trim()) : null;
  if (!m) return false;
  const first = Number(m[1]);
  const second = Number(m[2]);
  return first <= 12 && second <= 12 && first !== second;
}

/**
 * The day/month order a column of dates shows. A value with a first part above 12 is day-first, one with a second part
 * above 12 is month-first. "ambiguous": no value says (the file must be told); "conflict": the values disagree.
 */
export function resolveDateFormat(values: Array<string | undefined>): "DMY" | "MDY" | "ambiguous" | "conflict" {
  let dmy = false;
  let mdy = false;
  for (const value of values) {
    const m = value ? NUMERIC_DATE.exec(value.trim()) : null;
    if (!m) continue;
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[2]) > 12) mdy = true;
  }
  return dmy && mdy ? "conflict" : dmy ? "DMY" : mdy ? "MDY" : "ambiguous";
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
    // "auto" settles only what the value itself shows (a day above 12). 01/02/2026 reads either way, so it is refused
    // here; parseStatement settles a whole column from its other rows, and refuses what the column cannot settle.
    if (format === "auto" && first <= 12 && second <= 12 && first !== second) return null;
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
  let balanceLines = 0;
  const decimal = settings.decimalSeparator ?? ".";

  // "auto" is settled from the whole date column, never guessed per row.
  const dateFormat = settings.dateFormat === "auto" ? resolveDateFormat(table.rows.map((raw) => raw[mapping.date])) : settings.dateFormat;
  if (dateFormat === "conflict") warnings.push("The dates disagree about day/month order (some are day-first, some month-first). Choose the date format explicitly.");
  const ambiguous = dateFormat === "ambiguous" && table.rows.some((raw) => isAmbiguousDate(raw[mapping.date]));
  if (ambiguous) warnings.push("Dates such as 01/02/2026 could be day-first or month-first and nothing in the file settles it. Choose the date format (DMY or MDY); those rows were skipped, not guessed.");

  table.rows.forEach((raw, index) => {
    const rawDate = raw[mapping.date];
    const date = dateFormat === "conflict" && NUMERIC_DATE.test((rawDate ?? "").trim())
      ? null
      : parseDate(rawDate, dateFormat === "ambiguous" || dateFormat === "conflict" ? "auto" : dateFormat);
    const description = raw[mapping.description] ?? "";
    const reference = mapping.reference !== null ? raw[mapping.reference] ?? "" : "";
    const account = mapping.account !== null ? raw[mapping.account] ?? "" : "";

    let amount: number | null = null;
    if (mapping.debit !== null || mapping.credit !== null) {
      const debit = mapping.debit !== null ? parseAmount(raw[mapping.debit], decimal) ?? 0 : 0;
      const credit = mapping.credit !== null ? parseAmount(raw[mapping.credit], decimal) ?? 0 : 0;
      amount = kind === "bank" ? credit - debit : debit - credit;
    } else if (mapping.amount !== null) {
      amount = parseAmount(raw[mapping.amount], decimal);
    }

    if (isBalanceLine(amount, description, mapping.balance != null ? raw[mapping.balance] : undefined, decimal)) {
      balanceLines += 1;
      return;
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

  if (balanceLines > 0) warnings.push(`Ignored ${balanceLines} opening/closing balance line${balanceLines === 1 ? "" : "s"}; they are balances, not transactions.`);
  if (rows.length === 0) warnings.push("No usable rows. Check the header mapping and date/amount format.");
  return { kind, rows, mapping, warnings };
}
