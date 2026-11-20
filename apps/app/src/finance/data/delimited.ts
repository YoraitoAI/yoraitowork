/**
 * Delimited text (CSV, TSV) split into rows. Pure and format-neutral: no heading vocabulary, no guessing of which
 * row holds the headings. Callers choose the heading row themselves (the data operations take it from the flow).
 */

export type DelimitedTable = { headers: string[]; rows: string[][] };

/**
 * Split text into rows of cells: quotes, escaped quotes, CRLF. Blank lines are dropped unless `keepEmptyRows`.
 * The delimiter is the one given, or the first line's tab, semicolon or comma, whichever it holds most of.
 */
export function splitDelimited(input: string, delimiter?: string, keepEmptyRows = false): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const chosen =
    delimiter ??
    (firstLine.includes("\t") ? "\t" : firstLine.split(";").length > firstLine.split(",").length ? ";" : ",");

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endRow = () => {
    row.push(field);
    if (keepEmptyRows || row.some((cell) => cell.trim() !== "")) rows.push(row);
    row = [];
    field = "";
  };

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
    if (char === '"') quoted = true;
    else if (char === chosen) {
      row.push(field);
      field = "";
    } else if (char === "\n") endRow();
    else if (char !== "\r") field += char;
  }
  endRow();
  return rows;
}

/** Headings from the row at `headerRow` (zero-based, default the first), the rows below it as data. Cells are trimmed. */
export function parseDelimited(input: string, delimiter?: string, headerRow = 0, keepEmptyRows = false): DelimitedTable {
  const rows = splitDelimited(input, delimiter, keepEmptyRows);
  if (rows.length === 0) return { headers: [], rows: [] };
  const index = Number.isInteger(headerRow) && headerRow >= 0 ? Math.min(headerRow, rows.length - 1) : 0;
  return {
    headers: (rows[index] ?? []).map((header) => header.trim()),
    rows: rows.slice(index + 1).map((line) => line.map((cell) => cell.trim())),
  };
}
