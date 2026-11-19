import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openXlsxWorkbook, readZipEntryData, listZipEntries, utf8Text } from "@openwork/workbook";
import { workbookWriteTool } from "../src/finance/operations";

async function withDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "wb-formulas-"));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

async function sheetXml(bytes: Uint8Array): Promise<string> {
  const entry = (await listZipEntries(bytes)).find((item) => item.name === "xl/worksheets/sheet1.xml")!;
  return utf8Text(await readZipEntryData(bytes, entry));
}

describe("workbook.write formula cells", () => {
  test("writes { formula } cells with their cached values, and text starting with = stays text", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "register.xlsx");
      await workbookWriteTool.run({
        path,
        sheets: [{
          name: "Register",
          rows: [
            ["Item", "Qty", "Rate", "Amount", "Note"],
            ["A", 2, 10, { formula: "B2*C2", value: 20 }, "=B2*C2"],
            ["B", 3, 5, { formula: "=B3*C3" }, null],
            ["Total", null, null, { formula: "SUM(D2:D3)", value: 35 }, { formula: "IF(D4>0,\"ok\",\"check\")", value: "ok" }],
            ["Ties", null, null, { formula: "D4=35", value: true }, null],
          ],
        }],
      });
      const bytes = new Uint8Array(await readFile(path));
      const workbook = await openXlsxWorkbook(bytes);
      const sheet = await workbook.readSheet(workbook.sheets[0]!);
      const byRef = new Map(sheet.cells.map((cell) => [cell.reference, cell]));
      expect(sheet.formulaCount).toBe(5);
      expect(byRef.get("D2")?.formula).toBe("B2*C2");
      expect(byRef.get("D2")?.rawValue).toBe("20");
      expect(byRef.get("D3")?.formula).toBe("B3*C3"); // the leading "=" is dropped
      expect(byRef.get("D3")?.rawValue).toBeUndefined();
      expect(byRef.get("D4")?.rawValue).toBe("35");
      expect(byRef.get("E4")?.formula).toBe("IF(D4>0,\"ok\",\"check\")");
      expect(byRef.get("E4")?.rawValue).toBe("ok");
      expect(byRef.get("D5")?.rawValue).toBe("1");
      expect(byRef.get("E2")?.formula).toBeUndefined();
      expect(byRef.get("E2")?.displayedValue).toBe("=B2*C2");

      const xml = await sheetXml(bytes);
      expect(xml).toContain(`<c r="E4" t="str"><f>IF(D4&gt;0,&quot;ok&quot;,&quot;check&quot;)</f><v>ok</v></c>`);
      expect(xml).toContain(`<c r="D5" t="b"><f>D4=35</f><v>1</v></c>`);
      // Excel recalculates every formula when the file opens.
      const workbookXml = utf8Text(await readZipEntryData(bytes, (await listZipEntries(bytes)).find((item) => item.name === "xl/workbook.xml")!));
      expect(workbookXml).toContain(`fullCalcOnLoad="1"`);
    });
  });

  test("refuses formulas that reach outside the workbook", async () => {
    await withDir(async (dir) => {
      for (const formula of ["WEBSERVICE(\"https://example.com\")", "cmd|'/c calc'!A0", "[Other.xlsx]Sheet1!A1"]) {
        await expect(workbookWriteTool.run({ path: join(dir, "bad.xlsx"), sheets: [{ rows: [[{ formula }]] }] })).rejects.toThrow(/only calculations inside the workbook/);
      }
    });
  });

  test("the input schema accepts formula cells and rejects other objects", () => {
    const schema = workbookWriteTool.inputSchema;
    expect(schema.safeParse({ path: "x.xlsx", sheets: [{ rows: [[{ formula: "A1+1", value: 2 }]] }] }).success).toBe(true);
    expect(schema.safeParse({ path: "x.xlsx", sheets: [{ rows: [[{ formula: "" }]] }] }).success).toBe(false);
    expect(schema.safeParse({ path: "x.xlsx", sheets: [{ rows: [[{ formula: "A1", style: "bold" }]] }] }).success).toBe(false);
    expect(schema.safeParse({ path: "x.xlsx", sheets: [{ rows: [[{ value: 2 }]] }] }).success).toBe(false);
  });
});
