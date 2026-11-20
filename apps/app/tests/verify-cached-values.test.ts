import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { verifyCachedValues } from "../src/finance/calc/verify-cached";
import { workbookWriteTool } from "../src/finance/operations";

// A cached value is what previews show until Excel recalculates, so one that the formula does not produce is a wrong
// number on screen. The formulas below are the ones the engine writes (SUM, IF, SUMIFS, ABS, cross-sheet references).

const f = (formula: string, value?: number | string | boolean) => (value === undefined ? { formula } : { formula, value });

describe("cached formula values", () => {
  test("agreeing values are checked and pass, including formulas that depend on formulas", () => {
    const check = verifyCachedValues([{
      name: "Lines",
      rows: [
        ["Item", "Qty", "Rate", "Amount"],
        ["A", 2, 10, f("B2*C2", 20)],
        ["B", 3, 5, f("B3*C3")],
        ["Total", null, null, f("SUM(D2:D3)", 35)],
        ["Check", null, null, f("IF(ABS(D4-35)<0.005,\"ok\",\"check\")", "ok")],
      ],
    }]);
    expect(check).toEqual({ checked: 3, mismatches: [], unchecked: [] });
  });

  test("a wrong cached value is reported with the number the formula gives", () => {
    const check = verifyCachedValues([{ name: "S", rows: [[1, 2, 3, f("SUM(A1:C1)", 7)]] }]);
    expect(check.mismatches).toEqual([{ sheet: "S", cell: "D1", formula: "SUM(A1:C1)", cached: 7, computed: 6 }]);
  });

  test("references to another sheet, quoted names, and SUMIFS are computed", () => {
    const check = verifyCachedValues([
      { name: "Data", rows: [["a", 10], ["b", 5], ["a", 7]] },
      { name: "My Report", rows: [[f("SUMIFS(Data!B1:B3,Data!A1:A3,\"a\")", 17), f("'My Report'!A1*2", 34), f("Data!B2+Data!B3", 99)]] },
    ]);
    expect(check.checked).toBe(3);
    expect(check.mismatches.map((m) => m.cell)).toEqual(["C1"]);
    expect(check.mismatches[0]).toMatchObject({ cached: 99, computed: 12 });
  });

  test("IF only evaluates the branch it takes", () => {
    const check = verifyCachedValues([{ name: "S", rows: [[0, f("IF(A1=0,0,10/A1)", 0), f("IF(A1<>0,10/A1,\"n/a\")", "n/a")]] }]);
    expect(check).toEqual({ checked: 2, mismatches: [], unchecked: [] });
  });

  test("a formula the check cannot compute is reported as not checked, never as correct", () => {
    const check = verifyCachedValues([{ name: "S", rows: [[1, f("VLOOKUP(A1,D1:E2,2,FALSE)", 4), f("A1/0", 1)]] }]);
    expect(check.checked).toBe(0);
    expect(check.mismatches).toEqual([]);
    expect(check.unchecked.map((u) => u.cell)).toEqual(["B1", "C1"]);
    expect(check.unchecked[0]?.reason).toContain("VLOOKUP");
    expect(check.unchecked[1]?.reason).toContain("division by zero");
  });

  test("a formula without a cached value has nothing to check", () => {
    expect(verifyCachedValues([{ rows: [[1, f("A1+1")]] }])).toEqual({ checked: 0, mismatches: [], unchecked: [] });
  });

  test("a cell that refers back to itself is not checked", () => {
    const check = verifyCachedValues([{ rows: [[f("B1+1", 2), f("A1+1", 3)]] }]);
    expect(check.checked).toBe(0);
    expect(check.unchecked).toHaveLength(2);
  });
});

describe("workbook.write and cached values", () => {
  test("refuses a workbook whose cached value does not match its formula, with the numbers, and writes nothing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wb-cached-"));
    try {
      const path = join(dir, "bad.xlsx");
      await expect(workbookWriteTool.run({
        path,
        sheets: [{ name: "Report", rows: [[100, 250, f("A1+B1", 400)]] }],
      })).rejects.toThrow("Report!C1: A1+B1 is 350, but the cached value given is 400");
      expect(existsSync(path)).toBe(false);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  test("writes the workbook and says which cached values could not be checked", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wb-cached-"));
    try {
      const path = join(dir, "ok.xlsx");
      const out = await workbookWriteTool.run({
        path,
        sheets: [{ name: "Report", rows: [[1, f("A1+1", 2), f("VLOOKUP(A1,D1:E1,2,FALSE)", 2)]] }],
      }) as { warnings?: string[] };
      expect(existsSync(path)).toBe(true);
      expect(out.warnings?.[0]).toContain("1 cached value could not be checked");
      expect(out.warnings?.[0]).toContain("Report!C1");
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
