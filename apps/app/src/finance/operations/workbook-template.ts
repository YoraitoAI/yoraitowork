import { z } from "zod";
import { buildZip, columnIndex, columnLetters, listZipEntries, openXlsxWorkbook, parseCellReference, readZipEntryData, unsafeFormulaReason, utf8Bytes, utf8Text, zipEntryMap, type XlsxCellInput } from "@openwork/workbook";
import { sha256 } from "../hash";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const cellValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const target = z.object({
  sheet: z.string().min(1),
  cell: z.string().regex(/^\$?[A-Za-z]{1,3}\$?\d{1,7}$/),
  value: cellValue.optional(),
  formula: z.string().optional(),
  source: z.string().optional(),
});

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

function setCell(xml: string, reference: string, value: XlsxCellInput): string {
  const escaped = reference.replace(/\$/g, "");
  const cellPattern = new RegExp(`<c\\b[^>]*\\br="${escaped}"[^>]*>[\\s\\S]*?<\\/c>|<c\\b[^>]*\\br="${escaped}"[^>]*\\/>`, "i");
  const existing = cellPattern.exec(xml);
  const style = existing?.[0].match(/\bs="(\d+)"/)?.[1];
  const styleAttribute = style ? ` s="${style}"` : "";
  const next = renderCell(escaped, value, styleAttribute);
  if (existing) return existing[0] ? xml.replace(existing[0], next) : xml;
  const parsed = parseCellReference(escaped);
  if (!parsed) throw new Error(`Invalid cell reference: ${reference}`);
  const rowPattern = new RegExp(`<row\\b[^>]*\\br="${parsed.row}"[^>]*(?:\\/>|>[\\s\\S]*?<\\/row>)`, "i");
  const row = rowPattern.exec(xml);
  if (row) {
    if (/\/>$/.test(row[0])) return xml.replace(row[0], row[0].replace(/\/>$/, `>${next}</row>`));
    return xml.replace(row[0], row[0].replace(/<\/row>$/, `${next}</row>`));
  }
  return xml.replace("</sheetData>", `<row r="${parsed.row}">${next}</row></sheetData>`);
}

function ensureCalc(xml: string, needed: boolean): string {
  if (!needed) return xml;
  if (/<calcPr\b/.test(xml)) return xml.replace(/<calcPr\b([^>]*?)\/>/, (_match, attrs) => `<calcPr${attrs} fullCalcOnLoad="1"/>`);
  return xml.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
}

function updateDimension(xml: string, maxRow: number, maxColumn: number): string {
  if (!maxRow || !maxColumn) return xml;
  const existing = /<dimension\b[^>]*ref="[A-Za-z]+\d+:([A-Za-z]+)(\d+)"/.exec(xml);
  if (existing) {
    const existingColumn = columnIndex(existing[1]);
    const existingRow = Number(existing[2]);
    if (existingRow > maxRow) maxRow = existingRow;
    if (existingColumn > maxColumn) maxColumn = existingColumn;
  }
  return xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${columnLetters(maxColumn)}${maxRow}"/>`);
}

export const workbookTemplateTool = defineFinanceTool({
  name: "workbook.template",
  title: "Write values into an XLSX template",
  description: "Open an existing .xlsx template, write named cells or formulas while preserving styles and other sheets, and return a cell-level evidence list.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    templatePath: z.string().min(1),
    path: z.string().min(1),
    cells: z.array(target).min(1),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    cells: z.array(z.object({ sheet: z.string(), cell: z.string(), value: z.union([z.string(), z.number(), z.boolean(), z.null()]), formula: z.string().optional(), source: z.string().optional(), valueHash: z.string(), style: z.number().optional() })),
  }),
  async run(input) {
    const { readFile, mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const template = new Uint8Array(await readFile(input.templatePath));
    const workbook = await openXlsxWorkbook(template);
    const bySheet = new Map<string, typeof input.cells>();
    for (const cell of input.cells) {
      const found = workbook.sheets.find((sheet) => sheet.name === cell.sheet);
      if (!found) throw new Error(`Template has no sheet named ${cell.sheet}.`);
      bySheet.set(found.path, [...(bySheet.get(found.path) ?? []), cell]);
    }
    const entries = listZipEntries(template);
    const files = [];
    let formulaNeeded = false;
    for (const entry of entries) {
      let data = await readZipEntryData(template, entry);
      const targets = bySheet.get(entry.name);
      if (targets) {
        let xml = utf8Text(data);
        for (const cell of targets) {
          const reference = cell.cell.replace(/\$/g, "");
          const value: XlsxCellInput = cell.formula ? { formula: cell.formula } : (cell.value ?? null);
          if (cell.formula) {
            const reason = unsafeFormulaReason(cell.formula);
            if (reason) throw new Error(`Formula ${cell.cell}: ${reason}`);
            formulaNeeded = true;
          }
          xml = setCell(xml, reference, value);
        }
        const refs = targets.map((cell) => parseCellReference(cell.cell)).filter((ref): ref is { row: number; column: number } => Boolean(ref));
        const maxRow = Math.max(0, ...refs.map((ref) => ref.row));
        const maxColumn = Math.max(0, ...refs.map((ref) => ref.column));
        xml = updateDimension(xml, maxRow, maxColumn);
        data = utf8Bytes(xml);
      } else if (entry.name === "xl/workbook.xml") {
        data = utf8Bytes(ensureCalc(utf8Text(data), input.cells.some((cell) => Boolean(cell.formula))));
      }
      files.push({ name: entry.name, data });
    }
    const encoded = await buildZip(files);
    await mkdir(dirname(input.path), { recursive: true });
    await writeFile(input.path, encoded);
    const cells = await Promise.all(input.cells.map(async (cell) => ({
      sheet: cell.sheet, cell: cell.cell.replace(/\$/g, ""), value: cell.formula ? null : (cell.value ?? null),
      ...(cell.formula ? { formula: cell.formula.replace(/^=/, "") } : {}),
      ...(cell.source ? { source: cell.source } : {}),
      valueHash: await sha256({ sheet: cell.sheet, cell: cell.cell.replace(/\$/g, ""), value: cell.value ?? null, formula: cell.formula ?? null }),
    })));
    return { path: input.path, sha256: await sha256(Array.from(encoded)), bytes: encoded.byteLength, cells };
  },
});

export const workbookTemplateOperations: FinanceTool[] = [workbookTemplateTool];
