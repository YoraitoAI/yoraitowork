import { describe, expect, test } from "bun:test";

import { plainErrorMessage, addLine, checkJournalForm, emptyJournalForm, journalTotals, parseTypedAmount, removeLine, setDate, setLine, toJournalInput, type JournalFormState } from "../src/finance/journal/form-model";
import { validateJournal } from "../src/finance/journal/validate";

const filled = (): JournalFormState => ({
  entity: "Example Co", period: "2026-09", date: "2026-09-30", currency: "usd", memo: "Accrue September rent",
  lines: [
    { account: "6100 Rent", description: "", debit: "1,250.50", credit: "" },
    { account: "2100 Accrued liabilities", description: "Rent accrual", debit: "", credit: "$1,250.50" },
  ],
});

describe("parseTypedAmount", () => {
  test("reads plain, comma and currency-sign amounts; blank is zero", () => {
    expect(parseTypedAmount("1250.5")).toBe(1250.5);
    expect(parseTypedAmount("1,250.50")).toBe(1250.5);
    expect(parseTypedAmount(" $ 1,250.50 ")).toBe(1250.5);
    expect(parseTypedAmount(".5")).toBe(0.5);
    expect(parseTypedAmount("")).toBe(0);
    expect(parseTypedAmount("   ")).toBe(0);
  });

  test("anything that is not a number is NaN, so it can never be saved", () => {
    for (const bad of ["abc", "12abc", "1.2.3", "-5", "1e3", "--", "١٢٣", "5%"]) expect(Number.isNaN(parseTypedAmount(bad))).toBe(true);
  });
});

describe("the form uses the server's own validation", () => {
  test("a balanced journal passes and is normalised exactly as the server would", () => {
    const check = checkJournalForm(filled());
    expect(check.ok).toBe(true);
    expect(check.problems).toEqual([]);
    expect(check.journal?.currency).toBe("USD");
    expect(check.journal?.totals).toEqual({ debit: 1250.5, credit: 1250.5, difference: 0 });
    expect(check.journal).toEqual(validateJournal(toJournalInput(filled())).journal);
  });

  test("an unbalanced journal says by how much, in plain words", () => {
    const form = setLine(filled(), 1, { credit: "1,000" });
    const check = checkJournalForm(form);
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual([{ field: "balance", message: "Debits and credits differ by 250.50. They must be equal." }]);
  });

  test("each missing field is named against its own field", () => {
    const form: JournalFormState = { ...emptyJournalForm(new Date("2026-09-30T12:00:00Z")), currency: "" };
    const fields = checkJournalForm(form).problems.map((problem) => problem.field);
    expect(fields).toContain("entity");
    expect(fields).toContain("currency");
    expect(fields).toContain("memo");
    expect(fields).toContain("line-1-account");
    expect(fields).toContain("line-2-account");
  });

  test("a date outside the period, and a malformed period, are reported", () => {
    expect(checkJournalForm({ ...filled(), date: "2026-10-01" }).problems.map((p) => p.message)).toContain("The date must fall inside the period.");
    expect(checkJournalForm({ ...filled(), period: "Sept 2026" }).problems.map((p) => p.field)).toContain("period");
  });

  test("a line with both sides, or neither, is explained", () => {
    const both = checkJournalForm(setLine(filled(), 0, { credit: "5" }));
    expect(both.problems.some((p) => p.message === "Line 1 has both a debit and a credit; use one or the other.")).toBe(true);
    const neither = checkJournalForm(setLine(filled(), 0, { debit: "" }));
    expect(neither.problems.some((p) => p.message.includes("needs a debit or a credit"))).toBe(true);
  });

  test("an unreadable amount blocks saving and names the line", () => {
    const check = checkJournalForm(setLine(filled(), 0, { debit: "twelve" }));
    expect(check.ok).toBe(false);
    expect(check.problems.some((p) => p.field === "line-1-debit")).toBe(true);
  });

  test("a single line is refused", () => {
    const form = { ...filled(), lines: [filled().lines[0]!] };
    expect(checkJournalForm(form).problems.map((p) => p.message)).toContain("A journal needs at least two lines.");
  });
});

describe("totals", () => {
  test("add up live and flag a balanced entry", () => {
    expect(journalTotals(filled())).toEqual({ debit: 1250.5, credit: 1250.5, difference: 0, balanced: true });
  });

  test("an empty form is not 'balanced' just because both sides are zero", () => {
    expect(journalTotals(emptyJournalForm()).balanced).toBe(false);
  });

  test("unreadable text counts as zero in the footer instead of breaking it", () => {
    const totals = journalTotals(setLine(filled(), 0, { debit: "oops" }));
    expect(totals).toMatchObject({ debit: 0, credit: 1250.5, balanced: false });
  });

  test("cents are summed without floating point drift", () => {
    const form: JournalFormState = { ...filled(), lines: [
      { account: "A", description: "", debit: "0.10", credit: "" }, { account: "B", description: "", debit: "0.20", credit: "" },
      { account: "C", description: "", debit: "", credit: "0.30" },
    ] };
    expect(journalTotals(form)).toEqual({ debit: 0.3, credit: 0.3, difference: 0, balanced: true });
  });
});

describe("editing", () => {
  test("lines can be added and removed, but never below two", () => {
    let form = addLine(filled());
    expect(form.lines).toHaveLength(3);
    form = removeLine(removeLine(form, 2), 1);
    expect(form.lines).toHaveLength(2);
    expect(removeLine(form, 0)).toBe(form);
  });

  test("editing one line leaves the others and the original untouched", () => {
    const original = filled();
    const next = setLine(original, 0, { account: "7000 Other" });
    expect(next.lines[0]!.account).toBe("7000 Other");
    expect(next.lines[1]).toBe(original.lines[1]);
    expect(original.lines[0]!.account).toBe("6100 Rent");
  });

  test("changing the date moves the period with it; a half-typed date leaves it alone", () => {
    expect(setDate(filled(), "2026-11-05").period).toBe("2026-11");
    expect(setDate(filled(), "2026-1").period).toBe("2026-09");
  });

  test("a new form starts on today's month with two empty lines", () => {
    const form = emptyJournalForm(new Date("2026-11-05T08:00:00Z"));
    expect(form).toMatchObject({ period: "2026-11", date: "2026-11-05", currency: "USD" });
    expect(form.lines).toHaveLength(2);
  });
});

describe("plainErrorMessage", () => {
  test("strips Electron's wrapper and the Error prefix", () => {
    expect(plainErrorMessage(new Error("Error invoking remote method 'openwork:desktop': Error: The proposer cannot approve their own action."))).toBe("The proposer cannot approve their own action.");
  });
  test("leaves ordinary messages alone and handles non-errors and empties", () => {
    expect(plainErrorMessage(new Error("Invalid proposal id."))).toBe("Invalid proposal id.");
    expect(plainErrorMessage("boom")).toBe("boom");
    expect(plainErrorMessage(new Error("Error invoking remote method 'x': "))).toBe("Something went wrong.");
  });
});

describe("the date a new entry starts with", () => {
  test("is the day where the person is, not the day in London", () => {
    // Two in the morning and eleven at night, local time: one of them is another day in UTC anywhere but in London.
    expect(emptyJournalForm(new Date(2026, 10, 1, 2, 0))).toMatchObject({ date: "2026-11-01", period: "2026-11" });
    expect(emptyJournalForm(new Date(2026, 9, 31, 23, 0))).toMatchObject({ date: "2026-10-31", period: "2026-10" });
  });
});
