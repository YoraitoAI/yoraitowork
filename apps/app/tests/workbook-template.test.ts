import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openXlsxWorkbook, writeXlsxWorkbook } from "@openwork/workbook";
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
