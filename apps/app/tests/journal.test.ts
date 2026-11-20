import { describe, expect, test } from "bun:test";

import { validateJournal, type JournalInput } from "../src/finance/journal";

const journal: JournalInput = {
  entity: "Example Preparer",
  period: "2026-09",
  date: "2026-09-30",
  currency: "INR",
  memo: "Reclass prepaid rent",
  lines: [
    { account: "1100", accountName: "Prepaid rent", debit: 50_000, credit: 0 },
    { account: "6100", accountName: "Rent expense", debit: 0, credit: 50_000 },
  ],
};

describe("journal validation", () => {
  test("normalizes a balanced journal", () => {
    const result = validateJournal(journal);
    expect(result.ok).toBe(true);
    expect(result.journal?.totals).toEqual({ debit: 50_000, credit: 50_000, difference: 0 });
    expect(result.journal?.currency).toBe("INR");
  });

  test("rejects out-of-balance, zero-line, and period mismatches", () => {
    const unbalanced = validateJournal({ ...journal, lines: [journal.lines[0]!, { ...journal.lines[1]!, credit: 49_000 }] });
    expect(unbalanced.ok).toBe(false);
    expect(unbalanced.errors.join(" ")).toContain("out of balance");

    const zero = validateJournal({ ...journal, lines: [journal.lines[0]!, { ...journal.lines[1]!, credit: 0 }] });
    expect(zero.ok).toBe(false);
    expect(zero.errors.join(" ")).toContain("must have a debit or credit");

    const wrongPeriod = validateJournal({ ...journal, period: "2026-08" });
    expect(wrongPeriod.ok).toBe(false);
    expect(wrongPeriod.errors.join(" ")).toContain("date must fall inside period");
  });

  test("rejects a line with both debit and credit", () => {
    const result = validateJournal({ ...journal, lines: [{ account: "1100", debit: 100, credit: 100 }, journal.lines[1]!] });
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("both debit and credit");
  });
});
