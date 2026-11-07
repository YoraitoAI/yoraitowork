/**
 * LIBRARY ONLY, NOT SHIPPED IN THE APP. Nothing in the app calls groupBySettlementDate; it is exercised by tests
 * only. Grouping payments by settlement date is something the agent can write as SQL in a flow, which is where it
 * belongs. Do not describe it as a delivered feature. See docs/yoraito/LEGACY-HEURISTICS.md.
 */
import { normalizeHeader, parseDate } from "./parse";
import type { BankRecSettings, BankRecTxn, ParsedStatement } from "./types";
import { DEFAULT_BANK_REC_SETTINGS } from "./types";

/**
 * A payment gateway pays out in batches: many customer payments settle together and the bank shows ONE deposit.
 * The reconciliation matcher pairs one bank line with one ledger line, so a gateway export has to be rolled up
 * to one line per settlement date first. Found on a real statement and gateway export: grouped by settlement date,
 * 24 of 36 payout batches equal a single bank deposit exactly, while paired one by one only 73 of 406 matched.
 */
export type SettlementGroupResult = {
  rows: BankRecTxn[];
  /** Payments that had no readable settlement date and were left out of every batch. */
  skipped: number;
  /** How many payments went into each batch, by batch id. */
  members: Record<string, string[]>;
};

const round = (value: number) => Math.round(value * 100) / 100;

export function groupBySettlementDate(
  statement: ParsedStatement,
  headers: string[],
  settlementColumn: string,
  settings: BankRecSettings = DEFAULT_BANK_REC_SETTINGS,
): SettlementGroupResult {
  const wanted = normalizeHeader(settlementColumn);
  const index = headers.map(normalizeHeader).indexOf(wanted);
  if (index < 0) throw new Error(`Column "${settlementColumn}" was not found in this file.`);

  const batches = new Map<string, { total: number; ids: string[] }>();
  let skipped = 0;
  for (const row of statement.rows) {
    const date = parseDate(row.raw[index], settings.dateFormat);
    if (!date) { skipped += 1; continue; }
    const batch = batches.get(date) ?? { total: 0, ids: [] };
    batch.total += row.amount;
    batch.ids.push(row.id);
    batches.set(date, batch);
  }

  const members: Record<string, string[]> = {};
  const rows = [...batches.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, batch]): BankRecTxn => {
    const id = `${statement.kind}_settlement_${date}`;
    members[id] = batch.ids;
    return {
      id, date, amount: round(batch.total), reference: "", account: "", raw: [],
      description: `Settlement of ${batch.ids.length} payment${batch.ids.length === 1 ? "" : "s"} on ${date}`,
    };
  });
  return { rows, skipped, members };
}
