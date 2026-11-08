import { describe, expect, test } from "bun:test";

import { runBankReconciliation } from "../src/finance/bank-rec";
import { DEFAULT_BANK_REC_SETTINGS } from "../src/finance/bank-rec/types";

const txn = (id: string, date: string, amount: number, description: string) => ({ id, date, amount, description, reference: "", account: "", raw: [] });

describe("near-miss amounts", () => {
  // A narration threshold of 0 means the wording is not compared at all, which is what a rolled-up batch needs.
  const settings = { ...DEFAULT_BANK_REC_SETTINGS, narrationMinSimilarity: 0 };

  test("a pair a few units apart is flagged as an amount difference, not two unrelated lines", async () => {
    const bank = [txn("b1", "2026-09-05", 1000.03, "NEFT INWARD PAYOUT")];
    const ledger = [txn("l1", "2026-09-05", 1000, "Settlement of 12 payments on 2026-09-05")];
    const strict = await runBankReconciliation(bank, ledger);
    expect(strict.exceptions.map((exception) => exception.kind).sort()).toEqual(["unmatched_bank", "unmatched_ledger"]);
    const loose = await runBankReconciliation(bank, ledger, settings);
    expect(loose.exceptions.map((exception) => exception.kind)).toEqual(["amount_mismatch"]);
  });

  test("the closest amount is chosen, not the first one in the list", async () => {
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
  test("lowering the threshold flags a loosely worded near-miss; the default leaves it unmatched", async () => {
    const bank = [txn("b", "2026-09-05", 1000.03, "PAYMENT FROM ACME")];
    const ledger = [txn("l", "2026-09-05", 1000, "SETTLEMENT BATCH")];
    const normal = await runBankReconciliation(bank, ledger);
    expect(normal.exceptions.map((exception) => exception.kind).sort()).toEqual(["unmatched_bank", "unmatched_ledger"]);
    const lenient = await runBankReconciliation(bank, ledger, { ...DEFAULT_BANK_REC_SETTINGS, narrationMinSimilarity: 0 });
    expect(lenient.exceptions.map((exception) => exception.kind)).toEqual(["amount_mismatch"]);
  });
});
