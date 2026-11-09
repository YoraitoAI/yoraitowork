import { describe, expect, test } from "bun:test";

import { contractFailureMessage } from "../src/finance/operations/data-contract";

describe("a failed schema contract is said in plain words", () => {
  test("a renamed column names both and suggests a rename", () => {
    const message = contractFailureMessage("stmt", { missing: ["Amount"], extra: ["Value"], typeMismatches: [] });
    expect(message).toContain('the file has no column "Amount"');
    expect(message).toContain('an unexpected column "Value"');
    expect(message).toContain("may have been renamed");
    expect(message.startsWith("Schema contract failed for stmt:")).toBe(true);
    expect(message).not.toMatch(/[{}\[\]]/);
  });

  test("several columns and a changed type", () => {
    const message = contractFailureMessage("tb", { missing: ["Debit", "Credit"], extra: [], typeMismatches: [{ name: "Date", expected: "DATE", actual: "VARCHAR" }] });
    expect(message).toContain('no columns "Debit", "Credit"');
    expect(message).toContain('column "Date" holds VARCHAR values, not DATE');
    expect(message).not.toContain("renamed");
  });
});
