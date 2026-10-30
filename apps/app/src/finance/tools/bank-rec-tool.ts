import { z } from "zod";

import { runBankReconciliation } from "../bank-rec/matcher";
import {
  DEFAULT_BANK_REC_SETTINGS,
} from "../bank-rec/types";
import {
  bankRecRunSchema,
  bankRecSettingsSchema,
  bankRecTxnSchema,
} from "./schemas";
import { defineFinanceTool } from "./registry";

const inputSchema = z.object({
  bank: z.array(bankRecTxnSchema),
  ledger: z.array(bankRecTxnSchema),
  settings: bankRecSettingsSchema.optional(),
  createdAt: z.string().optional(),
});

export const bankRecMatchTool = defineFinanceTool({
  name: "finance.bank_rec.match",
  title: "Match bank transactions to ledger entries",
  description:
    "Deterministic one-to-one reconciliation. Returns matches with receipts and exceptions (timing, duplicate, amount mismatch, ambiguous, unmatched). Never writes.",
  category: "reconciliation",
  sideEffect: "read",
  inputSchema,
  outputSchema: bankRecRunSchema,
  async run(input) {
    return runBankReconciliation(
      input.bank,
      input.ledger,
      input.settings ?? DEFAULT_BANK_REC_SETTINGS,
      { createdAt: input.createdAt },
    );
  },
});
