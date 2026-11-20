import { buildZip, listZipEntries, readZipEntryData, utf8Bytes, utf8Text } from "./ooxml-package.js";
import {
  columnIndex,
  columnLetters,
  openXlsxWorkbook,
  parseCellReference,
  unsafeFormulaReason,
  type XlsxCellInput,
} from "./xlsx-workbook.js";

/**
 * Change individual cells of an existing .xlsx and leave everything else exactly as it was: other sheets, styles, number
 * formats, formulas in cells that are not edited, column widths. A cell that is edited keeps its style. This is the
 * opposite of rewriting the workbook from values, which would drop all of that.
 *
 * Cells and rows are inserted in order (Excel rejects a sheet whose cells are out of order), and a workbook that gains a
 * formula is flagged to recalculate when opened.
 */

export type XlsxCellEdit = {
  /** The sheet's name. */
  sheet: string;
  /** A1-style reference; `$` is ignored. */
  cell: string;
  /** The new value. Text is stored as text, never as a formula. Ignored when `formula` is given. */
  value?: string | number | boolean | null;
  /** A formula (with or without the leading `=`); checked by `unsafeFormulaReason`. */
  formula?: string;
};

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderCell(reference: string, value: XlsxCellInput, style: string): string {
  if (value === null || value === "") return "";
  if (typeof value === "number") return `<c r="${reference}"${style}><v>${Number.isFinite(value) ? value : "#NUM!"}</v></c>`;
  if (typeof value === "boolean") return `<c r="${reference}"${style} t="b"><v>${value ? 1 : 0}</v></c>`;
  if (typeof value === "object" && "formula" in value) {
    const reason = unsafeFormulaReason(value.formula);
    if (reason) throw new Error(`Formula ${reference}: ${reason}`);
    return `<c r="${reference}"${style}><f>${escapeXml(value.formula.replace(/^=/, ""))}</f></c>`;
  }
  const preserve = /^\s|\s$|\n/.test(String(value)) ? ' xml:space="preserve"' : "";
  return `<c r="${reference}"${style} t="inlineStr"><is><t${preserve}>${escapeXml(String(value))}</t></is></c>`;
}

/** Insert `cell` into one `<row>` element in column order. */
function insertCellInRow(rowXml: string, column: number, cell: string): string {
  if (/\/>$/.test(rowXml)) return rowXml.replace(/\/>$/, `>${cell}</row>`);
  const cellPattern = /<c\b[^>]*\br="([A-Za-z]+)\d+"/g;
  for (let match = cellPattern.exec(rowXml); match; match = cellPattern.exec(rowXml)) {
    if (columnIndex(match[1]!) > column) return rowXml.slice(0, match.index) + cell + rowXml.slice(match.index);
  }
  return rowXml.replace(/<\/row>$/, `${cell}</row>`);
}

function setCell(xml: string, reference: string, value: XlsxCellInput): string {
  const clean = reference.replace(/\$/g, "");
  const parsed = parseCellReference(clean);
  if (!parsed) throw new Error(`Invalid cell reference: ${reference}`);
  const cellPattern = new RegExp(`<c\\b[^>]*\\br="${clean}"[^>]*>[\\s\\S]*?<\\/c>|<c\\b[^>]*\\br="${clean}"[^>]*\\/>`, "i");
  const existing = cellPattern.exec(xml);
  const style = existing?.[0].match(/\bs="(\d+)"/)?.[1];
  const next = renderCell(clean, value, style ? ` s="${style}"` : "");
  if (existing) return xml.replace(existing[0], () => next);
  if (!next) return xml;

  const rowPattern = new RegExp(`<row\\b[^>]*\\br="${parsed.row}"[^>]*(?:\\/>|>[\\s\\S]*?<\\/row>)`, "i");
  const row = rowPattern.exec(xml);
  if (row) return xml.replace(row[0], () => insertCellInRow(row[0], parsed.column, next));

  // A new row goes before the first row that comes after it.
  const newRow = `<row r="${parsed.row}">${next}</row>`;
  const rows = /<row\b[^>]*\br="(\d+)"/g;
  for (let match = rows.exec(xml); match; match = rows.exec(xml)) {
    if (Number(match[1]) > parsed.row) return xml.slice(0, match.index) + newRow + xml.slice(match.index);
  }
  if (/<sheetData\s*\/>/.test(xml)) return xml.replace(/<sheetData\s*\/>/, () => `<sheetData>${newRow}</sheetData>`);
  return xml.replace("</sheetData>", () => `${newRow}</sheetData>`);
}

function ensureCalc(xml: string): string {
  if (/<calcPr\b/.test(xml)) {
    return xml.replace(/<calcPr\b([^>]*?)\/>/, (_match, attrs: string) => (/fullCalcOnLoad/.test(attrs) ? `<calcPr${attrs}/>` : `<calcPr${attrs} fullCalcOnLoad="1"/>`));
  }
  return xml.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
}

function updateDimension(xml: string, maxRow: number, maxColumn: number): string {
  if (!maxRow || !maxColumn) return xml;
  const existing = /<dimension\b[^>]*ref="[A-Za-z]+\d+:([A-Za-z]+)(\d+)"/.exec(xml);
  if (existing) {
    maxColumn = Math.max(maxColumn, columnIndex(existing[1]!));
    maxRow = Math.max(maxRow, Number(existing[2]));
  }
  return xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${columnLetters(maxColumn)}${maxRow}"/>`);
}

/**
 * Apply `edits` to the workbook and return the new bytes. Throws, naming the sheet or cell, for a sheet that is not in the
 * workbook, a bad reference, or an unsafe formula. Nothing is guessed or skipped.
 */
export async function patchXlsxCells(bytes: Uint8Array, edits: XlsxCellEdit[]): Promise<{ bytes: Uint8Array; formulas: boolean }> {
  const workbook = await openXlsxWorkbook(bytes);
  const bySheetPath = new Map<string, XlsxCellEdit[]>();
  for (const edit of edits) {
    const sheet = workbook.sheets.find((candidate) => candidate.name === edit.sheet);
    if (!sheet) throw new Error(`The workbook has no sheet named ${edit.sheet}.`);
    bySheetPath.set(sheet.path, [...(bySheetPath.get(sheet.path) ?? []), edit]);
  }
  const formulas = edits.some((edit) => Boolean(edit.formula));
  const files = [];
  for (const entry of listZipEntries(bytes)) {
    let data = await readZipEntryData(bytes, entry);
    const targets = bySheetPath.get(entry.name);
    if (targets) {
      let xml = utf8Text(data);
      // In row then column order, so rows and cells that are new land in order.
      const ordered = targets
        .map((edit) => {
          const ref = parseCellReference(edit.cell.replace(/\$/g, ""));
          if (!ref) throw new Error(`Invalid cell reference: ${edit.cell}`);
          return { edit, ref };
        })
        .sort((a, b) => a.ref.row - b.ref.row || a.ref.column - b.ref.column);
      for (const { edit, ref } of ordered) {
        if (edit.formula) {
          const reason = unsafeFormulaReason(edit.formula);
          if (reason) throw new Error(`Formula ${edit.cell}: ${reason}`);
        }
        const value: XlsxCellInput = edit.formula ? { formula: edit.formula } : (edit.value ?? null);
        xml = setCell(xml, `${columnLetters(ref.column)}${ref.row}`, value);
      }
      xml = updateDimension(xml, Math.max(...ordered.map(({ ref }) => ref.row)), Math.max(...ordered.map(({ ref }) => ref.column)));
      data = utf8Bytes(xml);
    } else if (formulas && entry.name === "xl/workbook.xml") {
      data = utf8Bytes(ensureCalc(utf8Text(data)));
    }
    files.push({ name: entry.name, data });
  }
  return { bytes: await buildZip(files), formulas };
}
