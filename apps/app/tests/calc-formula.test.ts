import { describe, expect, test } from "bun:test";

import {
  FormulaError,
  evaluateCell,
  evaluateFormula,
  type WorkbookSheet,
} from "../src/finance/calc/formula";

const sheet: WorkbookSheet = {
  name: "TB",
  cells: {
    A1: { ref: "A1", value: 10 },
    A2: { ref: "A2", value: 20 },
    A3: { ref: "A3", value: 30 },
    B1: { ref: "B1", formula: "SUM(A1:A3)" },
    B2: { ref: "B2", formula: "B1*2" },
    B3: { ref: "B3", formula: "=SUM(A1:A2)+A3" },
  },
};

describe("evaluateFormula", () => {
  test("evaluates a range in SUM", () => {
    const result = evaluateFormula("SUM(A1:A3)", (ref) => (sheet.cells[ref]?.value as number) ?? 0);
    expect(result.value).toBe(60);
    expect(result.refs.sort()).toEqual(["A1", "A2", "A3"]);
  });

  test("evaluates arithmetic and parentheses", () => {
    const result = evaluateFormula("(A1 + A2) * 2 - A3", (ref) => sheet.cells[ref]?.value as number);
    expect(result.value).toBe(30);
  });

  test("evaluates ABS and nested cell formulas", () => {
    expect(evaluateCell(sheet, "B2").value).toBe(120);
    expect(evaluateCell(sheet, "B3").value).toBe(60);
  });

  test("rejects an unknown cell", () => {
    expect(() => evaluateFormula("Z99", () => 0)).not.toThrow();
    expect(() => evaluateCell(sheet, "Z99")).toThrow(FormulaError);
  });

  test("rejects a circular reference", () => {
    const cyclic: WorkbookSheet = {
      name: "C",
      cells: {
        A1: { ref: "A1", formula: "A2+1" },
        A2: { ref: "A2", formula: "A1+1" },
      },
    };
    expect(() => evaluateCell(cyclic, "A1")).toThrow(FormulaError);
  });

  test("rejects division by zero", () => {
    expect(() => evaluateFormula("A1/0", () => 10)).toThrow(FormulaError);
  });
});
