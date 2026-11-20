/**
 * The shape of a financial statement and the pure helpers that build and format one.
 * No Node imports, so the renderer (the chat result card) and the operations
 * (report.statements, check.trial_balance) share one definition.
 */

export type StatementCell = number | string | null;

export type StatementRowData = {
  label: string;
  /** One value per column. Numbers are formatted; text is printed as given. */
  values: StatementCell[];
  style: "normal" | "heading" | "subtotal" | "total";
  indent: number;
};

export type StatementData = {
  title: string;
  subtitle?: string;
  /** Titles of the value columns (the label column has no title). */
  columns: string[];
  rows: StatementRowData[];
  notes?: string;
};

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

/** True when the value looks like a QuickBooks report (a label column, a value column and rows). */
export function isQuickBooksReport(report: unknown): boolean {
  const qb = report as QbReport | null | undefined;
  const columns = qb?.Columns?.Column;
  return Array.isArray(columns) && columns.length >= 2 && Array.isArray(qb?.Rows?.Row);
}

/** Flatten a QuickBooks report (sections, data rows, summaries) into statement rows. Rejects a shape it does not recognise. */
export function quickBooksReportToStatement(report: unknown, title?: string, notes?: string): StatementData {
  const qb = report as QbReport;
  const columnList = qb?.Columns?.Column;
  const topRows = qb?.Rows?.Row;
  if (!Array.isArray(columnList) || columnList.length < 2 || !Array.isArray(topRows)) {
    throw new Error("This is not a QuickBooks report: it needs Columns.Column (a label column and at least one value column) and Rows.Row.");
  }
  const columns = columnList.slice(1).map((column) => column.ColTitle || "Amount");
  const rows: StatementRowData[] = [];

  const valuesOf = (data: QbCol[] | undefined, label: string): StatementCell[] => {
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

/** 1234.5 -> "1,234.50"; -5 -> "(5.00)". */
export function formatAmount(value: number): string {
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 && Number(text.replace(/,/g, "")) !== 0 ? `(${text})` : text;
}

/* ---------- Any table-shaped result ---------- */

const MAX_TABLE_COLUMNS = 8;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toCell = (value: unknown): StatementCell => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  return JSON.stringify(value);
};

/**
 * A result that already is a statement: columns (text) and rows with a label and a value per column. Null for
 * anything else, so a bad shape falls through to the next reading instead of being forced into this one.
 */
export function statementDataFrom(value: unknown): StatementData | null {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows) || value.rows.length === 0) return null;
  if (value.columns.length === 0 || !value.columns.every((column) => typeof column === "string")) return null;
  const styles = new Set(["normal", "heading", "subtotal", "total"]);
  const rows: StatementRowData[] = [];
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.label !== "string" || !Array.isArray(row.values)) return null;
    rows.push({
      label: row.label,
      values: row.values.map(toCell),
      style: typeof row.style === "string" && styles.has(row.style) ? (row.style as StatementRowData["style"]) : "normal",
      indent: typeof row.indent === "number" ? Math.min(Math.max(Math.trunc(row.indent), 0), 6) : 0,
    });
  }
  return {
    title: typeof value.title === "string" && value.title ? value.title : "Result",
    ...(typeof value.subtitle === "string" && value.subtitle ? { subtitle: value.subtitle } : {}),
    columns: value.columns as string[],
    rows,
    ...(typeof value.notes === "string" && value.notes ? { notes: value.notes } : {}),
  };
}

/**
 * Any list of records as a table: the first column labels the row, the next ones (up to eight) are values. The column
 * names come from `columns` or `headers` when the result has them, else from the first record. Null when there are no
 * records or fewer than two columns, so a result that is not tabular shows nothing here.
 */
export function recordsToStatement(value: unknown): StatementData | null {
  if (!isRecord(value) || !Array.isArray(value.rows) || value.rows.length === 0 || !value.rows.every(isRecord)) return null;
  const records = value.rows as Record<string, unknown>[];
  const named = [value.columns, value.headers].find((list): list is string[] => Array.isArray(list) && list.length > 0 && list.every((name) => typeof name === "string"));
  const names = named ?? Object.keys(records[0]!);
  if (names.length < 2) return null;
  const [labelName, ...valueNames] = names;
  const shownNames = valueNames.slice(0, MAX_TABLE_COLUMNS);
  const hiddenColumns = valueNames.length - shownNames.length;
  const note = [
    value.truncated === true ? "The result was cut off at the tool's row limit." : "",
    hiddenColumns > 0 ? `${hiddenColumns} more ${hiddenColumns === 1 ? "column is" : "columns are"} in the technical details.` : "",
  ].filter(Boolean).join(" ");
  return {
    title: "Result",
    subtitle: `${records.length} ${records.length === 1 ? "row" : "rows"}`,
    columns: shownNames,
    rows: records.map((record) => ({
      label: String(toCell(record[labelName!]) ?? ""),
      values: shownNames.map((name) => toCell(record[name])),
      style: "normal" as const,
      indent: 0,
    })),
    ...(note ? { notes: note } : {}),
  };
}
