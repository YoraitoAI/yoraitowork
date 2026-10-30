import type { JournalInput, JournalValidation, JournalLine, NormalizedJournal } from "./types";

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function lineErrors(line: JournalLine, index: number): string[] {
  const errors: string[] = [];
  const prefix = `lines[${index}]`;
  if (!line.account?.trim()) errors.push(`${prefix}.account is required`);
  if (!Number.isFinite(line.debit) || line.debit < 0) errors.push(`${prefix}.debit must be >= 0`);
  if (!Number.isFinite(line.credit) || line.credit < 0) errors.push(`${prefix}.credit must be >= 0`);
  if (line.debit > 0 && line.credit > 0) errors.push(`${prefix} cannot have both debit and credit`);
  if (line.debit <= 0 && line.credit <= 0) errors.push(`${prefix} must have a debit or credit`);
  return errors;
}

export function validateJournal(input: JournalInput): JournalValidation {
  const errors: string[] = [];
  if (!input.entity?.trim()) errors.push("entity is required");
  if (!/^\d{4}-\d{2}$/.test(input.period ?? "")) errors.push("period must be YYYY-MM");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date ?? "")) errors.push("date must be YYYY-MM-DD");
  if (input.date && input.period && !input.date.startsWith(input.period)) errors.push("date must fall inside period");
  if (!input.currency?.trim()) errors.push("currency is required");
  if (!input.memo?.trim()) errors.push("memo is required");
  if (!Array.isArray(input.lines) || input.lines.length < 2) errors.push("journal needs at least two lines");
  for (const [index, line] of (input.lines ?? []).entries()) errors.push(...lineErrors(line, index));

  const debit = round((input.lines ?? []).reduce((sum, line) => sum + (Number.isFinite(line.debit) ? line.debit : 0), 0));
  const credit = round((input.lines ?? []).reduce((sum, line) => sum + (Number.isFinite(line.credit) ? line.credit : 0), 0));
  const difference = round(debit - credit);
  if (Math.abs(difference) > 0.005) errors.push(`journal is out of balance by ${difference.toFixed(2)}`);

  const journal: NormalizedJournal | null = errors.length
    ? null
    : {
        ...input,
        entity: input.entity.trim(),
        memo: input.memo.trim(),
        currency: input.currency.trim().toUpperCase(),
        lines: input.lines.map((line) => ({
          ...line,
          account: line.account.trim(),
          debit: round(line.debit),
          credit: round(line.credit),
        })),
        totals: { debit, credit, difference },
      };
  return { ok: errors.length === 0, errors, journal };
}
