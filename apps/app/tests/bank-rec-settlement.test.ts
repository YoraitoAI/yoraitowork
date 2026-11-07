import { describe, expect, test } from "bun:test";

import { groupBySettlementDate, parseDelimited, parseStatement, runBankReconciliation } from "../src/finance/bank-rec";
import { DEFAULT_BANK_REC_SETTINGS } from "../src/finance/bank-rec/types";

const NL = String.fromCharCode(10);
// Invented gateway export: three payments settle on 5 Sep, one on 6 Sep, one has no settlement date.
const gatewayCsv = [
  "Payment ID,Customer Name,Value Date,Settlement Date,Net Amount",
  "p1,Alice,2026-09-03,5-Sep-26,100.10",
  "p2,Bob,2026-09-03,5-Sep-26,200.20",
  "p3,Cara,2026-09-04,5-Sep-26,50.05",
  "p4,Dan,2026-09-05,6-Sep-26,75.00",
  "p5,Eve,2026-09-05,,10.00",
].join(NL);
const bankCsv = [
  "Date,Description,Debit,Credit",
  "2026-09-05,GATEWAY PAYOUT,,350.35",
  "2026-09-06,GATEWAY PAYOUT,,75.00",
  "2026-09-07,UNRELATED RECEIPT,,999.00",
].join(NL);

describe("groupBySettlementDate", () => {
  const table = parseDelimited(gatewayCsv);
  const statement = parseStatement("ledger", table);

  test("rolls payments up to one line per settlement date, summing in cents", () => {
    const grouped = groupBySettlementDate(statement, table.headers, "Settlement Date");
    expect(grouped.rows.map((row) => [row.date, row.amount])).toEqual([["2026-09-05", 350.35], ["2026-09-06", 75]]);
    expect(grouped.rows[0]!.description).toBe("Settlement of 3 payments on 2026-09-05");
    expect(grouped.rows[1]!.description).toBe("Settlement of 1 payment on 2026-09-06");
    expect(grouped.skipped).toBe(1);
    expect(grouped.members["ledger_settlement_2026-09-05"]).toHaveLength(3);
  });

  test("a payout batch then matches the single bank deposit it was paid as", async () => {
    const bank = parseStatement("bank", parseDelimited(bankCsv)).rows;
    const grouped = groupBySettlementDate(statement, table.headers, "Settlement Date");
    const run = await runBankReconciliation(bank, grouped.rows);
    expect(run.stats.matched).toBe(2);
    expect(run.exceptions.map((exception) => exception.kind)).toEqual(["unmatched_bank"]);
    expect(run.exceptions[0]?.bank?.amount).toBe(999);
  });

  test("matching the payments one by one cannot do this, which is why grouping exists", async () => {
    const bank = parseStatement("bank", parseDelimited(bankCsv)).rows;
    const run = await runBankReconciliation(bank, statement.rows);
    expect(run.stats.matched).toBeLessThan(2);
  });

  test("an unknown column is a clear error", () => {
    expect(() => groupBySettlementDate(statement, table.headers, "Payout Date")).toThrow('Column "Payout Date" was not found');
  });

  test("the column name is matched however it is capitalised or punctuated", () => {
    expect(groupBySettlementDate(statement, table.headers, "settlement_date").rows).toHaveLength(2);
  });
});

describe("near-miss payout batches", () => {
  const txn = (id: string, date: string, amount: number, description: string) => ({ id, date, amount, description, reference: "", account: "", raw: [] });
  const settings = { ...DEFAULT_BANK_REC_SETTINGS, narrationOptional: true };

  test("a batch a few rupees off its deposit is flagged as an amount difference, not two unrelated lines", async () => {
    const bank = [txn("b1", "2026-09-05", 1000.03, "NEFT INWARD PAYOUT")];
    const ledger = [txn("l1", "2026-09-05", 1000, "Settlement of 12 payments on 2026-09-05")];
    const strict = await runBankReconciliation(bank, ledger);
    expect(strict.exceptions.map((exception) => exception.kind).sort()).toEqual(["unmatched_bank", "unmatched_ledger"]);
    const loose = await runBankReconciliation(bank, ledger, settings);
    expect(loose.exceptions.map((exception) => exception.kind)).toEqual(["amount_mismatch"]);
  });

  test("the closest batch is chosen, not the first one in the list", async () => {
    const bank = [txn("b1", "2026-09-05", 5000, "PAYOUT")];
    const ledger = [txn("far", "2026-09-05", 5200, "Settlement of 3 payments"), txn("near", "2026-09-05", 4999, "Settlement of 9 payments")];
    const run = await runBankReconciliation(bank, ledger, settings);
    const mismatch = run.exceptions.find((exception) => exception.kind === "amount_mismatch");
    expect(mismatch?.ledger?.id).toBe("near");
  });

  test("an amount outside the 5% band stays unmatched", async () => {
    const run = await runBankReconciliation([txn("b1", "2026-09-05", 1000, "PAYOUT")], [txn("l1", "2026-09-05", 2000, "Settlement")], settings);
    expect(run.exceptions.map((exception) => exception.kind).sort()).toEqual(["unmatched_bank", "unmatched_ledger"]);
  });
});

describe("narration similarity setting", () => {
  const txn = (id: string, amount: number, description: string) => ({ id, date: "2026-09-05", amount, description, reference: "", account: "", raw: [] });

  test("lowering the threshold flags a loosely worded near-miss; the default leaves it unmatched", async () => {
    const bank = [txn("b", 1000.03, "PAYMENT FROM ACME")];
    const ledger = [txn("l", 1000, "SETTLEMENT BATCH")];
    const normal = await runBankReconciliation(bank, ledger);
    expect(normal.exceptions.map((exception) => exception.kind).sort()).toEqual(["unmatched_bank", "unmatched_ledger"]);
    const lenient = await runBankReconciliation(bank, ledger, { ...DEFAULT_BANK_REC_SETTINGS, narrationMinSimilarity: 0 });
    expect(lenient.exceptions.map((exception) => exception.kind)).toEqual(["amount_mismatch"]);
  });
});
