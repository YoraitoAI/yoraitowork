import { cellInputFromText, columnLetters, openXlsxWorkbook, patchXlsxCells, sheetGridRows, writeXlsxWorkbook, type XlsxCellEdit } from "@openwork/workbook";

import type { Data } from "./open-target";

/** Cells the on-screen spreadsheet grid will show; the workbook package itself has no cell cap. */
const PREVIEW_MAX_CELLS = 250_000;

export type SpreadsheetRows = string[][];

function extension(name: string) {
  const clean = name.toLowerCase().split(/[?#]/)[0] ?? name.toLowerCase();
  const index = clean.lastIndexOf(".");
  
  return index >= 0 ? clean.slice(index + 1) : "";
}

function delimiterForName(name: string) {
  return extension(name) === "tsv" ? "\t" : ",";
}

function parseDelimited(content: string, delimiter: string): SpreadsheetRows {
  const rows: SpreadsheetRows = [];

  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    const next = content[index + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }

    if (char === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }

    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    if (char === "\r") {
      continue;
    }

    cell += char;
  }

  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length ? rows : [[""]];
}

function serializeDelimited(rows: SpreadsheetRows, delimiter: string) {
  return rows
    .map((row) => row.map((value) => {
      const cell = String(value ?? "");

      if (!cell.includes(delimiter) && !/["\r\n]/.test(cell)) {
        return cell;
      }
      
      return `"${cell.replace(/"/g, '""')}"`;
    }).join(delimiter))
    .join("\n") + "\n";
}

function unsupportedWorkbookMessage(ext: string) {
  if (ext === "xls") return "Legacy .xls workbooks can't be edited here. Save the file as .xlsx and open it again.";
  if (ext === "ods") return "OpenDocument spreadsheets can't be edited here. Export the file as .xlsx and open it again.";
  return null;
}

function workbookBytes(content: Data): Uint8Array {
  return new Uint8Array(content.kind === "binary" ? content.data : new ArrayBuffer(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);

  copy.set(bytes);

  return copy.buffer;
}

/** Names of the sheets in a workbook, in order. Delimited and unsupported files have none to choose between. */
export async function workbookSheetNames(input: { name: string; content: Data }): Promise<string[]> {
  if (extension(input.name) !== "xlsx") return [];
  const workbook = await openXlsxWorkbook(workbookBytes(input.content));
  return workbook.sheets.map((sheet, index) => {
    const name = (sheet as { name?: unknown }).name;
    return typeof name === "string" && name ? name : `Sheet ${index + 1}`;
  });
}

/**
 * Rows of the chosen sheet (the first by default) as a dense grid anchored at A1, so cell positions
 * survive a save. Values are the stored values: numbers as written, booleans
 * as TRUE/FALSE, date-formatted serials as ISO dates, formulas by their last
 * calculated result.
 */
export async function parseSpreadsheet(input: { name: string; content: Data; sheet?: number }): Promise<SpreadsheetRows> {
  const ext = extension(input.name);

  if (ext === "csv" || ext === "tsv") { 
    return parseDelimited(input.content.kind === "text" ? input.content.data : "", delimiterForName(input.name));
  }

  const unsupported = unsupportedWorkbookMessage(ext);
  if (unsupported) throw new Error(unsupported);

  const workbook = await openXlsxWorkbook(workbookBytes(input.content));
  // The workbook package reads and writes any number of cells; only this on-screen editable grid keeps a cap,
  // so opening a very large sheet can't freeze the window. Above it the grid says the sheet is too large to show.
  const target = workbook.sheets[input.sheet ?? 0] ?? workbook.sheets[0];
  const sheet = await workbook.readSheet(target, { cellLimit: PREVIEW_MAX_CELLS });

  return sheetGridRows(sheet, { maxCells: PREVIEW_MAX_CELLS });
}

/**
 * Writes the edited grid back. Delimited files stay text; workbooks become a
 * single-sheet .xlsx whose cells keep their value types (canonical numbers,
 * TRUE and FALSE) instead of turning every value into text. Text is never
 * turned into a formula: the editor cannot tell typed formulas from imported
 * text, so nothing saved here is executable.
 */
export async function serializeSpreadsheet(name: string, rows: SpreadsheetRows): Promise<Data> {
  const ext = extension(name);

  if (ext === "csv" || ext === "tsv") {
    return { kind: "text", data: serializeDelimited(rows, delimiterForName(name)) };
  }

  const unsupported = unsupportedWorkbookMessage(ext);
  if (unsupported) throw new Error(unsupported);

  const { bytes } = await writeXlsxWorkbook([
    { name: "Sheet1", header: false, rows: rows.map((row) => row.map((value) => cellInputFromText(String(value ?? "")))) },
  ]);

  return { kind: "binary", data: toArrayBuffer(bytes) };
}

/**
 * Saves the edited grid back into the file it came from. A workbook is changed cell by cell in place, so the formulas,
 * styles, number formats, column widths and other sheets that the grid does not show are kept; only the cells the person
 * changed are written, as values (text is never turned into a formula). Delimited files are rewritten as text.
 *
 * `baseRows` is the grid as it was loaded and `sheetName` the sheet that was edited.
 */
export async function saveSpreadsheet(input: { name: string; content: Data; rows: SpreadsheetRows; baseRows: SpreadsheetRows; sheetName?: string }): Promise<Data> {
  const ext = extension(input.name);
  if (ext !== "xlsx" || input.content.kind !== "binary" || !input.sheetName) return serializeSpreadsheet(input.name, input.rows);

  const edits: XlsxCellEdit[] = [];
  const height = Math.max(input.rows.length, input.baseRows.length);
  for (let row = 0; row < height; row += 1) {
    const width = Math.max(input.rows[row]?.length ?? 0, input.baseRows[row]?.length ?? 0);
    for (let column = 0; column < width; column += 1) {
      const next = String(input.rows[row]?.[column] ?? "");
      if (next === String(input.baseRows[row]?.[column] ?? "")) continue;
      edits.push({ sheet: input.sheetName, cell: `${columnLetters(column + 1)}${row + 1}`, value: cellInputFromText(next) as XlsxCellEdit["value"] });
    }
  }
  if (edits.length === 0) return input.content;
  const { bytes } = await patchXlsxCells(workbookBytes(input.content), edits);
  return { kind: "binary", data: toArrayBuffer(bytes) };
}
