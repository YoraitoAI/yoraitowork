import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import { documentLayoutTool, documentReadLayoutTool, layoutSpecSchema, type LayoutSpec } from "../src/finance/operations/layout-form";

// The reader has no customs knowledge: this is a made-up freight statement with its own spec. Two pages of the same
// shipment (the second continues the charges table), a header, a side-by-side table, wrapped descriptions, repeated
// blocks with a labelled grid, derived totals and checks.

type Row = Array<[number, string]>;
const draw = (page: PDFPage, font: PDFFont, y: number, row: Row) => { for (const [x, text] of row) page.drawText(text, { x, y, size: 7, font }); };

async function statement(options: { declaredTotal?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = (number: number) => {
    const p = doc.addPage([612, 792]);
    draw(p, font, 760, [[60, "FREIGHT STATEMENT"]]);
    draw(p, font, 745, [[60, "Statement No"], [160, "Date"], [240, "Mode"]]);
    draw(p, font, 736, [[60, "FS-0042"], [160, "2026-10-01"], [240, "SEA"]]);
    draw(p, font, 725, [[60, "Carrier:"], [100, "Example"], [140, "Lines"], [300, "Shipment"], [340, "SHP-7"]]);
    draw(p, font, 700, [[60, `CHARGES (Shipment SHP-7 page ${number})`]]);
    return p;
  };
  const first = page(1);
  draw(first, font, 680, [[60, "1.CONTAINER"], [130, "2.SEAL"], [200, "3.WEIGHT KG"], [330, "1.REF"], [380, "2.AMOUNT"]]);
  draw(first, font, 671, [[60, "CONT-1"], [130, "S-9"], [205, "1200.5"], [330, "R1"], [382, "40"]]);
  draw(first, font, 662, [[330, "R2"], [382, "60"]]);
  draw(first, font, 640, [[60, "1.LINE"], [100, "2.CODE"], [160, "3.DESCRIPTION"], [330, "4.AMOUNT"]]);
  draw(first, font, 628, [[62, "1"], [100, "FRT"], [160, "Ocean freight"], [335, "500.00"]]);
  draw(first, font, 619, [[160, "port to port"]]);
  draw(first, font, 610, [[62, "2"], [100, "THC"], [160, "Terminal handling"], [335, "120.50"]]);
  draw(first, font, 560, [[60, "TOTALS"]]);
  draw(first, font, 548, [[60, "1.DECLARED TOTAL"], [160, "2.CURRENCY"]]);
  draw(first, font, 539, [[62, options.declaredTotal ?? "700.50"], [160, "USD"]]);
  draw(first, font, 500, [[60, "GLOSSARY"]]);
  const second = page(2);
  draw(second, font, 640, [[60, "1.LINE"], [100, "2.CODE"], [160, "3.DESCRIPTION"], [330, "4.AMOUNT"]]);
  draw(second, font, 628, [[62, "3"], [100, "DOC"], [160, "Documentation"], [335, "80.00"]]);
  draw(second, font, 500, [[60, "GLOSSARY"]]);
  const blocks = doc.addPage([612, 792]);
  draw(blocks, font, 760, [[60, "TAX BLOCKS"]]);
  for (const [index, [line, rate, amount]] of [["1", "10", "50"], ["2", "5", "6.03"]].entries()) {
    const top = 730 - index * 80;
    draw(blocks, font, top, [[60, "1.LINE"], [110, "2.BASE"]]);
    draw(blocks, font, top - 9, [[62, line!], [112, "500"]]);
    draw(blocks, font, top - 20, [[60, "TAX"], [110, "1.VAT"], [160, "2.LEVY"]]);
    draw(blocks, font, top - 29, [[60, "Rate"], [112, rate!], [162, "0"]]);
    draw(blocks, font, top - 38, [[60, "Amount"], [112, amount!], [162, "0"]]);
  }
  return doc.save();
}

const SPEC: LayoutSpec = layoutSpecSchema.parse({
  name: "Freight statement (test form)",
  identify: { lines: ["FREIGHT STATEMENT"], message: "Not a freight statement." },
  header: [
    { kind: "below", line: "^Statement No\\b", fields: [{ field: "statementNo", index: 0 }, { field: "date", match: "^\\d{4}-\\d{2}-\\d{2}$" }, { field: "mode", index: -1 }] },
    { kind: "after", label: ["Carrier:"], fields: [{ field: "carrier", index: 0 }] },
    { kind: "after", label: ["Shipment"], fields: [{ field: "shipment", index: 0 }] },
  ],
  distinct: { field: "statementNo", message: "Several statements in one file: {values}." },
  defaults: { charges: [], references: [], taxes: [] },
  pages: [
    {
      title: "^CHARGES \\(",
      record: { list: "shipments", key: "id", keyFromTitle: "Shipment (\\S+) page", name: "a shipment" },
      readers: [
        { kind: "grid", heading: "^1\\.CONTAINER\\b", side: { split: "REF", take: "left" }, columns: { CONTAINER: "container", "WEIGHT KG": { field: "weightKg", type: "number" } } },
        { kind: "grid", heading: "^1\\.CONTAINER\\b", side: { split: "REF", take: "right" }, list: "references", stopAtHeading: true, require: ["ref"], columns: { REF: "ref", AMOUNT: { field: "amount", type: "number" } } },
        {
          kind: "rows", heading: "^1\\.LINE\\b", list: "charges", stop: "GLOSSARY|TOTALS",
          startWhen: { LINE: "^\\d+$" },
          text: { field: "description", afterValueOf: "CODE", before: "AMOUNT", within: 20 },
          columns: { LINE: { field: "line", type: "integer" }, CODE: "code", AMOUNT: { field: "amount", type: "number" } },
        },
        { kind: "grid", heading: "^1\\.DECLARED TOTAL\\b", columns: { "DECLARED TOTAL": { field: "declaredTotal", type: "number" }, CURRENCY: "currency" } },
      ],
    },
    {
      title: "^TAX BLOCKS$",
      readers: [{
        kind: "blocks", start: "^1\\.LINE\\b", list: "taxes", require: ["line"], readers: [
          { kind: "grid", heading: "^1\\.LINE\\b", columns: { LINE: { field: "line", type: "integer" }, BASE: { field: "base", type: "number" } } },
          { kind: "labeledGrid", heading: "^TAX\\s+\\d+\\.", list: "heads", nameField: "head", keepIf: ["rate", "amount"], rows: [{ label: "^Rate$", field: "rate", type: "number" }, { label: "^Amount$", field: "amount", type: "number" }] },
        ],
      }],
    },
  ],
  derive: [
    { each: "shipments", set: "chargesTotal", sum: "charges[].amount", round: 2 },
    { each: "taxes", set: "vat", sum: "heads[head=VAT].amount", round: 2 },
    { set: "modeName", map: { from: "mode", values: { SEA: "ocean", AIR: "air" }, default: "other" } },
  ],
  checks: [
    { each: "shipments", near: ["chargesTotal", "declaredTotal"], tolerance: 0.01, message: "Shipment {id}: charges add up to {a}, the statement says {b}." },
    { each: "taxes", find: { list: "$.shipments", match: { id: "$.shipment" }, as: "shipment" }, then: [
      { find: { list: "shipment.charges", match: { line: "line" }, as: "charge" }, missing: "Tax block for line {line} has no charge line." },
    ] },
  ],
});

async function read(bytes: Uint8Array, spec: LayoutSpec = SPEC) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-layout-"));
  try {
    const path = join(dir, "form.pdf");
    writeFileSync(path, bytes);
    return { result: await documentReadLayoutTool.run({ path, spec }) as { data: any; warnings: string[]; pages: number }, layout: await documentLayoutTool.run({ path, pages: [1] }) as any };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("document.read_layout", () => {
  test("reads a non-customs form from its own spec: header, side-by-side table, wrapped rows over two pages, blocks", async () => {
    const { result, layout } = await read(await statement());
    expect(result.warnings).toEqual([]);
    expect(result.data).toMatchObject({ statementNo: "FS-0042", date: "2026-10-01", mode: "SEA", modeName: "ocean", carrier: "Example", shipment: "SHP-7" });
    expect(result.data.shipments).toHaveLength(1);
    const shipment = result.data.shipments[0];
    expect(shipment).toMatchObject({ id: "SHP-7", container: "CONT-1", weightKg: 1200.5, declaredTotal: 700.5, currency: "USD", chargesTotal: 700.5 });
    expect(shipment.references).toEqual([{ ref: "R1", amount: 40 }, { ref: "R2", amount: 60 }]);
    expect(shipment.charges).toEqual([
      { line: 1, code: "FRT", description: "Ocean freight port to port", amount: 500 },
      { line: 2, code: "THC", description: "Terminal handling", amount: 120.5 },
      { line: 3, code: "DOC", description: "Documentation", amount: 80 },
    ]);
    expect(result.data.taxes).toEqual([
      { line: 1, base: 500, heads: [{ head: "VAT", rate: 10, amount: 50 }], vat: 50 },
      { line: 2, base: 500, heads: [{ head: "VAT", rate: 5, amount: 6.03 }], vat: 6.03 },
    ]);
    // document.layout shows the words and positions a spec author needs.
    const top = layout.pages[0].lines[0];
    expect(top.y).toBe(760);
    expect(top.words.map((word: { text: string }) => word.text)).toEqual(["FREIGHT", "STATEMENT"]);
    expect(Math.abs(top.words[0].x - 60)).toBeLessThanOrEqual(2); // the glyph box, not the pen position
  });

  test("checks in the spec report mismatches as warnings", async () => {
    const { result } = await read(await statement({ declaredTotal: "650.00" }));
    expect(result.warnings).toEqual(["Shipment SHP-7: charges add up to 700.5, the statement says 650."]);
  });

  test("refuses a file the spec does not identify, and a spec that is not valid", async () => {
    await expect(read(await statement(), { ...SPEC, identify: { lines: ["BILL OF LADING"], message: "Not a bill of lading." } })).rejects.toThrow("Not a bill of lading.");
    expect(layoutSpecSchema.safeParse({ ...SPEC, pages: [{ title: "x", readers: [{ kind: "grid" }] }] }).success).toBe(false);
  });
});
