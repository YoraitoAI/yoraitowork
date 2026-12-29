import { validateJournal } from "./validate";
import type { JournalInput, NormalizedJournal } from "./types";

/**
 * The journal intake form's state and rules. Amounts are kept as the text a person typed, and the form validates with
 * the SAME validateJournal the finance server uses, so a journal the form accepts is one the server accepts, and the
 * messages cannot drift apart. No model is involved anywhere in this path.
 */
export type JournalFormLine = { account: string; description: string; debit: string; credit: string };

export type JournalFormState = {
  entity: string;
  period: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  currency: string;
  memo: string;
  lines: JournalFormLine[];
};

export const emptyLine = (): JournalFormLine => ({ account: "", description: "", debit: "", credit: "" });

export function emptyJournalForm(now: Date = new Date(), currency = "USD"): JournalFormState {
  // The day where the person is. toISOString() is the day in London: yesterday on an Indian morning, tomorrow on an
  // American evening, and so the wrong period at a month end.
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { entity: "", period: date.slice(0, 7), date, currency, memo: "", lines: [emptyLine(), emptyLine()] };
}

/** A typed amount as a number: blank is 0; "1,234.50" and "$1,234.50" work; anything else is NaN so validation rejects it. */
export function parseTypedAmount(text: string): number {
  const cleaned = text.trim().replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  if (!/^\d*\.?\d+$|^\d+\.$/.test(cleaned)) return Number.NaN;
  return Number(cleaned);
}

export function toJournalInput(form: JournalFormState): JournalInput {
  return {
    entity: form.entity,
    period: form.period,
    date: form.date,
    currency: form.currency,
    memo: form.memo,
    lines: form.lines.map((line) => ({
      account: line.account,
      ...(line.description.trim() ? { description: line.description.trim() } : {}),
      debit: parseTypedAmount(line.debit),
      credit: parseTypedAmount(line.credit),
    })),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

export type JournalTotals = { debit: number; credit: number; difference: number; balanced: boolean };

/** Live totals for the footer. A line that cannot be read counts as 0 here; the error list says why it is wrong. */
export function journalTotals(form: JournalFormState): JournalTotals {
  const sum = (pick: (line: JournalFormLine) => string) => round(form.lines.reduce((total, line) => {
    const value = parseTypedAmount(pick(line));
    return total + (Number.isFinite(value) ? value : 0);
  }, 0));
  const debit = sum((line) => line.debit);
  const credit = sum((line) => line.credit);
  const difference = round(debit - credit);
  return { debit, credit, difference, balanced: debit > 0 && Math.abs(difference) <= 0.005 };
}

export type JournalFormCheck = {
  ok: boolean;
  /** Plain-language messages, in form order, each with the field it belongs to. */
  problems: Array<{ field: string; message: string }>;
  journal: NormalizedJournal | null;
};

function fieldOf(error: string): { field: string; message: string } {
  const line = /^lines\[(\d+)\]\.?(\w*)\s*(.*)$/.exec(error);
  if (line) {
    const n = Number(line[1]) + 1;
    const what = line[2];
    const rest = line[3] || "is not valid";
    if (what === "account") return { field: `line-${n}-account`, message: `Line ${n}: enter an account.` };
    if (what === "debit" || what === "credit") return { field: `line-${n}-${what}`, message: `Line ${n}: the ${what} must be a number that is zero or more.` };
    return { field: `line-${n}`, message: `Line ${n} ${rest}.`.replace("cannot have both debit and credit", "has both a debit and a credit; use one or the other").replace("must have a debit or credit", "needs a debit or a credit") };
  }
  if (error === "entity is required") return { field: "entity", message: "Enter the entity." };
  if (error === "period must be YYYY-MM") return { field: "period", message: "Enter the period as year and month, for example 2026-09." };
  if (error === "date must be YYYY-MM-DD") return { field: "date", message: "Enter the date as year-month-day, for example 2026-09-30." };
  if (error === "date must fall inside period") return { field: "date", message: "The date must fall inside the period." };
  if (error === "currency is required") return { field: "currency", message: "Enter the currency, for example USD." };
  if (error === "memo is required") return { field: "memo", message: "Enter a memo that says why this entry is being made." };
  if (error === "journal needs at least two lines") return { field: "lines", message: "A journal needs at least two lines." };
  const balance = /^journal is out of balance by (-?[\d.]+)$/.exec(error);
  if (balance) return { field: "balance", message: `Debits and credits differ by ${Math.abs(Number(balance[1])).toFixed(2)}. They must be equal.` };
  return { field: "form", message: error };
}

export function checkJournalForm(form: JournalFormState): JournalFormCheck {
  const result = validateJournal(toJournalInput(form));
  return { ok: result.ok, problems: result.errors.map(fieldOf), journal: result.journal };
}

export function setLine(form: JournalFormState, index: number, patch: Partial<JournalFormLine>): JournalFormState {
  return { ...form, lines: form.lines.map((line, at) => at === index ? { ...line, ...patch } : line) };
}

export const addLine = (form: JournalFormState): JournalFormState => ({ ...form, lines: [...form.lines, emptyLine()] });

/** Never go below two lines: a journal needs a debit side and a credit side. */
export function removeLine(form: JournalFormState, index: number): JournalFormState {
  return form.lines.length <= 2 ? form : { ...form, lines: form.lines.filter((_, at) => at !== index) };
}

/** Keeps the period in step with the date, which is the thing people actually edit. */
export function setDate(form: JournalFormState, date: string): JournalFormState {
  return { ...form, date, period: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 7) : form.period };
}

/**
 * Electron wraps an error thrown in the main process as "Error invoking remote method 'channel': Error: <message>".
 * People should see only <message>, for example "The proposer cannot approve their own action."
 */
export function plainErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^(?:[A-Za-z]*Error):\s*/, "").trim() || "Something went wrong.";
}
