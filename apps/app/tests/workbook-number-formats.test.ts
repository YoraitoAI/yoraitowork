import { describe, expect, test } from "bun:test";
import { listZipEntries, openXlsxWorkbook, readZipEntryData, utf8Text, writeXlsxWorkbook } from "@openwork/workbook";

async function entryText(bytes: Uint8Array, name: string): Promise<string> {
  const entry = (await listZipEntries(bytes)).find((item) => item.name === name)!;
  return utf8Text(await readZipEntryData(bytes, entry));
}

const styleOf = (sheetXml: string, reference: string) => sheetXml.match(new RegExp(`<c r="${reference}"(?: t="[A-Za-z]+")?(?: s="(\\d+)")?`))?.[1] ?? "0";

describe("xlsx writer number formats", () => {
  test("applies a format to the numbers and formulas in its range; a later range wins", async () => {
    const { bytes } = await writeXlsxWorkbook([{
      name: "Costs",
      rows: [
        ["Item", "Amount", "Share"],
        ["A", 1805.242234, 0.035213589],
        ["Total", { formula: "SUM(B2:B2)", value: 1805.242234 }, 1],
      ],
      formats: [
        { range: "B2:C3", format: "#,##0.00" },
        { range: "C2:C3", format: "0.0000%" },
      ],
    }]);
    const styles = await entryText(bytes, "xl/styles.xml");
    expect(styles).toContain('<numFmt numFmtId="164" formatCode="#,##0.00"/>');
    expect(styles).toContain('<numFmt numFmtId="165" formatCode="0.0000%"/>');
    expect(styles).toContain('<cellXfs count="4">');
    const sheet = await entryText(bytes, "xl/worksheets/sheet1.xml");
    expect(styleOf(sheet, "A1")).toBe("1"); // header stays bold
    expect(styleOf(sheet, "B1")).toBe("1");
    expect(styleOf(sheet, "A2")).toBe("0"); // outside every range
    expect(styleOf(sheet, "B2")).toBe("2");
    expect(styleOf(sheet, "B3")).toBe("2");
    expect(styleOf(sheet, "C2")).toBe("3");

    const workbook = await openXlsxWorkbook(bytes);
    const cells = new Map((await workbook.readSheet(workbook.sheets[0]!)).cells.map((cell) => [cell.reference, cell]));
    expect(cells.get("B2")?.rawValue).toBe("1805.242234"); // the stored value is unchanged
    expect(cells.get("B2")?.numberFormat).toBe("#,##0.00");
    expect(cells.get("C2")?.numberFormat).toBe("0.0000%");
  });

  test("one style per format code across sheets", async () => {
    const { bytes } = await writeXlsxWorkbook([
      { name: "One", header: false, rows: [[1.5]], formats: [{ range: "A1", format: "#,##0.00" }] },
      { name: "Two", header: false, rows: [[2.5]], formats: [{ range: "A1", format: "#,##0.00" }] },
    ]);
    expect((await entryText(bytes, "xl/styles.xml")).match(/<numFmt /g)?.length).toBe(1);
    expect(styleOf(await entryText(bytes, "xl/worksheets/sheet2.xml"), "A1")).toBe("2");
  });

  test("without formats the styles are as before", async () => {
    const { bytes } = await writeXlsxWorkbook([{ name: "Plain", rows: [["Item", "Amount"], ["A", 1.25]] }]);
    const styles = await entryText(bytes, "xl/styles.xml");
    expect(styles).not.toContain("<numFmts");
    expect(styles).toContain('<cellXfs count="2">');
  });

  test("refuses a range that is not A1 notation", async () => {
    await expect(writeXlsxWorkbook([{ name: "Bad", rows: [[1]], formats: [{ range: "amounts", format: "#,##0.00" }] }]))
      .rejects.toThrow('number format range "amounts"');
  });
});
