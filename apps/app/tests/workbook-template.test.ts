import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listZipEntries, openXlsxWorkbook, patchXlsxCells, readZipEntryData, utf8Text, writeXlsxWorkbook } from "@openwork/workbook";
import { workbookTemplateTool } from "../src/finance/operations/workbook-template";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { createFinanceToolRegistry } from "../src/finance/tools";

describe("workbook.template", () => {
  test("writes cells into a template without replacing formulas, styles, or other sheets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-template-"));
    try {
      const template = await writeXlsxWorkbook([
        { name: "Summary", rows: [["Revenue", "Amount"], ["Item", 125], ["Total", { formula: "SUM(B2:B2)" }]] },
        { name: "Notes", header: false, rows: [["Keep this sheet"]] },
      ]);
      const templatePath = join(dir, "template.xlsx");
      await Bun.write(templatePath, template.bytes);
      const outputPath = join(dir, "output.xlsx");
      const result = await workbookTemplateTool.run({
        templatePath, path: outputPath,
        cells: [
          { sheet: "Summary", cell: "A1", value: "Revenue", source: "step.revenue" },
          { sheet: "Summary", cell: "B2", value: 125, source: "step.total" },
        ],
      }) as { cells: Array<{ cell: string; valueHash: string; source?: string }> };
      expect(result.cells).toHaveLength(2);
      expect(result.cells[1]?.valueHash).toHaveLength(64);
      expect(result.cells[1]?.source).toBe("step.total");
      const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(outputPath)));
      const summary = workbook.sheets.find((sheet) => sheet.name === "Summary")!;
      const data = await workbook.readSheet(summary);
      const byRef = new Map(data.cells.map((cell) => [cell.reference, cell]));
      expect(byRef.get("B2")?.rawValue).toBe("125");
      expect(byRef.get("B3")?.formula).toBe("SUM(B2:B2)");
      expect(byRef.get("A1")?.styleIndex).toBe("1");
      const notes = await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === "Notes")!);
      expect(notes.cells[0]?.displayedValue ?? notes.cells[0]?.rawValue).toBe("Keep this sheet");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("adds cell evidence to the run manifest", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-template-"));
    try {
      const template = await writeXlsxWorkbook([{ name: "Summary", rows: [["Revenue", "Amount"], ["Total", 0]] }]);
      const templatePath = join(dir, "template.xlsx");
      await Bun.write(templatePath, template.bytes);
      const flow: FlowDefinition = {
        schemaVersion: 1, id: "cell-evidence", name: "Cell evidence", version: 1, createdAt: "2026-11-02T00:00:00.000Z", inputSlots: [],
        steps: [{ id: "fill", op: "workbook.template", input: { templatePath, path: join(dir, "output.xlsx"), cells: [{ sheet: "Summary", cell: "B2", value: 125, source: "steps.total" }] } }],
      };
      const result = await runFlow(flow, {}, { tools: createFinanceToolRegistry(), randomId: () => "cells" });
      expect(result.status).toBe("ok");
      expect(result.manifest?.cellEvidence?.[0]).toMatchObject({ stepId: "fill", sheet: "Summary", cell: "B2", source: "steps.total" });
      expect(result.manifest?.cellEvidence?.[0]?.inputHash).toHaveLength(64);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("rejects an unknown sheet and unsafe formulas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-template-"));
    try {
      const template = await writeXlsxWorkbook([{ name: "Sheet1", rows: [["x"]] }]);
      const templatePath = join(dir, "template.xlsx");
      await Bun.write(templatePath, template.bytes);
      await expect(workbookTemplateTool.run({ templatePath, path: join(dir, "a.xlsx"), cells: [{ sheet: "Missing", cell: "A1", value: 1 }] })).rejects.toThrow("no sheet");
      await expect(workbookTemplateTool.run({ templatePath, path: join(dir, "b.xlsx"), cells: [{ sheet: "Sheet1", cell: "A1", formula: "WEBSERVICE(\"http://x\")" }] })).rejects.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("patchXlsxCells: change some cells, keep everything else", () => {
  const sheetXml = async (bytes: Uint8Array, sheetName: string) => {
    const workbook = await openXlsxWorkbook(bytes);
    const sheet = workbook.sheets.find((candidate) => candidate.name === sheetName)!;
    const entry = listZipEntries(bytes).find((candidate) => candidate.name === sheet.path)!;
    return utf8Text(await readZipEntryData(bytes, entry));
  };
  const refs = (xml: string) => [...xml.matchAll(/<c\b[^>]*\br="([A-Z]+\d+)"/g)].map((match) => match[1]!);
  const make = async () => (await writeXlsxWorkbook([
    { name: "Data", header: false, rows: [["a1", "", "c1"], ["a2", "", { formula: "SUM(1,2)" }], [], [], ["a5"]] },
    { name: "Other", header: false, rows: [["keep me", 7]] },
  ])).bytes;

  test("an edited cell changes, and its sheet-mates, other sheets and formulas stay as they were", async () => {
    const original = await make();
    const { bytes, formulas } = await patchXlsxCells(original, [{ sheet: "Data", cell: "A1", value: "changed" }]);
    expect(formulas).toBe(false);
    const workbook = await openXlsxWorkbook(bytes);
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Data", "Other"]);
    const data = await workbook.readSheet(workbook.sheets[0]!);
    const byRef = new Map(data.cells.map((cell) => [cell.reference, cell]));
    expect(byRef.get("A1")?.displayedValue ?? byRef.get("A1")?.rawValue).toBe("changed");
    expect(byRef.get("C2")?.formula).toBe("SUM(1,2)");
    const other = await workbook.readSheet(workbook.sheets[1]!);
    expect(other.cells.map((cell) => cell.displayedValue ?? cell.rawValue)).toEqual(["keep me", "7"]);
  });

  test("new cells and rows land in order, whatever order the edits come in", async () => {
    const { bytes } = await patchXlsxCells(await make(), [
      { sheet: "Data", cell: "A7", value: "end" },
      { sheet: "Data", cell: "B1", value: "middle" },
      { sheet: "Data", cell: "A3", value: "new row" },
      { sheet: "Data", cell: "D1", value: "after" },
    ]);
    const xml = await sheetXml(bytes, "Data");
    expect(refs(xml)).toEqual(["A1", "B1", "C1", "D1", "A2", "C2", "A3", "A5", "A7"]);
    expect(/<dimension ref="A1:D7"/.test(xml)).toBe(true);
  });

  test("text that starts with = is stored as text; a formula is stored as one and the workbook recalculates", async () => {
    const { bytes, formulas } = await patchXlsxCells(await make(), [
      { sheet: "Data", cell: "B1", value: "=1+1" },
      { sheet: "Data", cell: "B2", formula: "A5&\"x\"" },
    ]);
    expect(formulas).toBe(true);
    const xml = await sheetXml(bytes, "Data");
    expect(xml).toContain('<c r="B1" t="inlineStr"><is><t>=1+1</t></is></c>');
    expect(xml).toContain('<f>A5&amp;&quot;x&quot;</f>');
    const entry = listZipEntries(bytes).find((candidate) => candidate.name === "xl/workbook.xml")!;
    expect(utf8Text(await readZipEntryData(bytes, entry))).toContain('fullCalcOnLoad="1"');
  });

  test("a missing sheet, a bad reference and an unsafe formula are refused by name", async () => {
    const original = await make();
    await expect(patchXlsxCells(original, [{ sheet: "Nope", cell: "A1", value: 1 }])).rejects.toThrow("no sheet named Nope");
    await expect(patchXlsxCells(original, [{ sheet: "Data", cell: "ZZZZ9", value: 1 }])).rejects.toThrow("Invalid cell reference: ZZZZ9");
    await expect(patchXlsxCells(original, [{ sheet: "Data", cell: "A1", formula: 'WEBSERVICE("http://x")' }])).rejects.toThrow("A1");
  });
});
