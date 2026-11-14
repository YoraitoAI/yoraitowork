import { buildZip, utf8Bytes } from "@openwork/workbook";
import type { Statement } from "./statements";

/** What the Excel pack needs to know about the pack as a whole. */
export type PackFrame = {
  title: string;
  entity: string;
  period: string;
  basis?: string;
  preparedBy?: string;
  preparedOn: string;
  notes?: string;
};

const CELL_TEXT_MAX = 32_767;
const SHEET_NAME_MAX = 31;
const SHEET_NAME_BAD = /[\u0000-\u001f[\]:*?/\\]/;

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function columnLetters(column: number): string {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

/* ---------- Styles: one registry, so every distinct look is defined once ---------- */

type Look = {
  font?: "normal" | "bold" | "title" | "grey";
  number?: boolean;
  border?: "none" | "bottom" | "top" | "total";
  align?: "left" | "right";
  indent?: number;
  wrap?: boolean;
};

class StyleBook {
  private readonly looks: Look[] = [{}];
  private readonly index = new Map<string, number>([["{}", 0]]);

  of(look: Look): number {
    const key = JSON.stringify(look, Object.keys(look).sort());
    const found = this.index.get(key);
    if (found !== undefined) return found;
    this.looks.push(look);
    this.index.set(key, this.looks.length - 1);
    return this.looks.length - 1;
  }

  xml(): string {
    const fontId = { normal: 0, bold: 1, title: 2, grey: 3 } as const;
    const borderId = { none: 0, bottom: 1, top: 2, total: 3 } as const;
    const xfs = this.looks
      .map((look) => {
        const alignment = look.align || look.indent || look.wrap
          ? `<alignment${look.align ? ` horizontal="${look.align}"` : look.indent ? ' horizontal="left"' : ""}${look.indent ? ` indent="${look.indent}"` : ""}${look.wrap ? ' wrapText="1" vertical="top"' : ""}/>`
          : "";
        const attrs = `numFmtId="${look.number ? 164 : 0}" fontId="${fontId[look.font ?? "normal"]}" fillId="0" borderId="${borderId[look.border ?? "none"]}" xfId="0"` +
          `${look.number ? ' applyNumberFormat="1"' : ""}${look.font && look.font !== "normal" ? ' applyFont="1"' : ""}${look.border && look.border !== "none" ? ' applyBorder="1"' : ""}${alignment ? ' applyAlignment="1"' : ""}`;
        return alignment ? `<xf ${attrs}>${alignment}</xf>` : `<xf ${attrs}/>`;
      })
      .join("");
    const thin = '<color auto="1"/>';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00_);(#,##0.00)"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="4"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin">${thin}</bottom><diagonal/></border><border><left/><right/><top style="thin">${thin}</top><bottom/><diagonal/></border><border><left/><right/><top style="thin">${thin}</top><bottom style="double">${thin}</bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.looks.length}">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

/* ---------- Sheets ---------- */

type Cell = { value: string | number | null; look?: Look; /** Write an empty cell that carries its style (a rule across a gap). */ blank?: boolean };
type SheetBuild = { name: string; rows: Cell[][]; widths: number[]; freezeRows: number; landscape: boolean };

function cellXml(reference: string, cell: Cell, styles: StyleBook): string {
  const value = cell.value;
  const s = cell.look ? styles.of(cell.look) : 0;
  const style = s > 0 ? ` s="${s}"` : "";
  if (value === null || value === "") return cell.blank && s > 0 ? `<c r="${reference}"${style}/>` : "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Cell ${reference} holds a number that is not finite.`);
    return `<c r="${reference}"${style}><v>${value}</v></c>`;
  }
  if (value.length > CELL_TEXT_MAX) throw new Error(`Cell ${reference} holds ${value.length} characters; Excel allows ${CELL_TEXT_MAX}.`);
  const preserve = /^\s|\s$|\n/.test(value) ? ' xml:space="preserve"' : "";
  return `<c r="${reference}" t="inlineStr"${style}><is><t${preserve}>${escapeXml(value)}</t></is></c>`;
}

function sheetXml(sheet: SheetBuild, styles: StyleBook): string {
  const rowsXml = sheet.rows
    .map((row, rowIndex) => {
      const cells = row.map((cell, columnIndex) => cellXml(`${columnLetters(columnIndex + 1)}${rowIndex + 1}`, cell, styles)).filter(Boolean);
      return cells.length ? `<row r="${rowIndex + 1}">${cells.join("")}</row>` : "";
    })
    .join("");
  const columns = sheet.widths.length;
  const dimension = sheet.rows.length && columns ? `A1:${columnLetters(columns)}${sheet.rows.length}` : "A1";
  const pane = sheet.freezeRows > 0
    ? `<sheetView workbookViewId="0"><pane ySplit="${sheet.freezeRows}" topLeftCell="A${sheet.freezeRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView>`
    : '<sheetView workbookViewId="0"/>';
  const cols = `<cols>${sheet.widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${dimension}"/><sheetViews>${pane}</sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowsXml}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="${sheet.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

/** The sheet name is the statement's title unless it names one. A name Excel cannot use is rejected, never rewritten. */
function sheetNameFor(statement: Statement & { sheetName?: string }, taken: Set<string>): string {
  const name = statement.sheetName ?? statement.title;
  const source = statement.sheetName ? `sheetName "${name}"` : `title "${name}"`;
  const fix = statement.sheetName ? "Choose another sheetName." : "Give the statement a sheetName of 31 characters or fewer.";
  if (name.length > SHEET_NAME_MAX) throw new Error(`The ${source} is ${name.length} characters; an Excel sheet name is at most ${SHEET_NAME_MAX}. ${fix}`);
  const bad = name.match(SHEET_NAME_BAD);
  if (bad) throw new Error(`The ${source} contains "${bad[0]}", which an Excel sheet name cannot hold. ${fix}`);
  if (name.startsWith("'") || name.endsWith("'")) throw new Error(`The ${source} starts or ends with an apostrophe, which an Excel sheet name cannot. ${fix}`);
  const lower = name.toLowerCase();
  if (lower === "history" || lower === "cover") throw new Error(`The ${source} is reserved ("${name}"). ${fix}`);
  if (taken.has(lower)) throw new Error(`Two statements would both be the sheet "${name}". Give one a different sheetName.`);
  taken.add(lower);
  return name;
}

export async function buildStatementsWorkbook(frame: PackFrame, statements: Array<Statement & { sheetName?: string }>): Promise<{ bytes: Uint8Array; sheets: Array<{ name: string; rows: number }> }> {
  const styles = new StyleBook();
  const taken = new Set<string>(["cover"]);
  const names = statements.map((statement) => sheetNameFor(statement, taken));

  const text = (value: string | undefined | null, look?: Look): Cell => ({ value: value ?? null, ...(look ? { look } : {}) });
  const cover: Cell[][] = [
    [text(frame.title, { font: "title" })],
    [],
    [text("Entity", { font: "grey" }), text(frame.entity, { font: "bold" })],
    [text("Period", { font: "grey" }), text(frame.period, { font: "bold" })],
    ...(frame.basis ? [[text("Basis", { font: "grey" }), text(frame.basis, { font: "bold" })]] : []),
    ...(frame.preparedBy ? [[text("Prepared by", { font: "grey" }), text(frame.preparedBy, { font: "bold" })]] : []),
    [text("Prepared on", { font: "grey" }), text(frame.preparedOn, { font: "bold" })],
    ...(frame.notes ? [[], [text(frame.notes, { font: "grey" })]] : []),
    [],
    [text("Contents", { font: "bold", border: "bottom" }), text("Sheet", { font: "bold", border: "bottom" })],
    ...statements.map((statement, index) => [text(statement.title), text(names[index])]),
  ];
  const builds: SheetBuild[] = [{ name: "Cover", rows: cover, widths: [28, 48], freezeRows: 0, landscape: false }];

  statements.forEach((statement, index) => {
    const columns = statement.columns.length;
    const rows: Cell[][] = [
      [text(statement.title, { font: "title" })],
      [text(frame.entity, { font: "grey" })],
      [text(statement.subtitle ?? "", { font: "grey" })],
      [],
      [text("", { font: "bold", border: "bottom" }), ...statement.columns.map((column) => text(column, { font: "bold", border: "bottom", align: "right" }))],
    ];
    let labelWidth = 24;
    for (const row of statement.rows) {
      const bold = row.style !== "normal";
      const border = row.style === "total" ? "total" : row.style === "subtotal" ? "top" : "none";
      labelWidth = Math.max(labelWidth, row.label.length + row.indent * 2 + 2);
      rows.push([
        text(row.label, { ...(bold ? { font: "bold" as const } : {}), ...(row.indent ? { indent: row.indent } : {}) }),
        ...Array.from({ length: columns }, (_, column): Cell => {
          const value = row.values[column] ?? null;
          // A rule still runs across an empty cell of a subtotal or total row, so the line has no gaps.
          if (value === null || value === "") return border === "none" ? { value: null } : { value: null, blank: true, look: { border } };
          if (typeof value === "number") return { value, look: { number: true, ...(bold ? { font: "bold" as const } : {}), border } };
          return { value, look: { align: "right", ...(bold ? { font: "bold" as const } : {}), border } };
        }),
      ]);
    }
    if (statement.notes) rows.push([], [text(statement.notes, { font: "grey" })]);
    builds.push({
      name: names[index]!,
      rows,
      widths: [Math.min(70, labelWidth), ...Array.from({ length: columns }, () => 16)],
      freezeRows: 5,
      landscape: columns > 3,
    });
  });

  const sheetsXml = builds.map((sheet) => sheetXml(sheet, styles));
  const files = [
    {
      name: "[Content_Types].xml",
      data: utf8Bytes(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${builds.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    },
    {
      name: "_rels/.rels",
      data: utf8Bytes(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    },
    {
      name: "xl/workbook.xml",
      data: utf8Bytes(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${builds.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: utf8Bytes(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${builds.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${builds.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    },
    { name: "xl/styles.xml", data: utf8Bytes(styles.xml()) },
    ...sheetsXml.map((xml, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: utf8Bytes(xml) })),
  ];
  return { bytes: await buildZip(files), sheets: builds.map((sheet) => ({ name: sheet.name, rows: sheet.rows.length })) };
}
