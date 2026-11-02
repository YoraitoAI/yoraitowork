import { z } from "zod";

import { createQuickBooksClient, quickBooksConfigFromEnv, quickBooksConnectionFromEnv } from "../connectors/quickbooks";
import { sha256 } from "../hash";
import { normalizedJournalSchema } from "../journal/schema";
import { journalApprovalStore } from "../journal/store";
import { quickBooksConnectionSchema } from "./schemas";
import { defineFinanceTool } from "./registry";
import type { ApprovalStoreLike } from "../approvals";

export function createQuickBooksJournalTools(store: ApprovalStoreLike = journalApprovalStore) {
const postJournalTool = defineFinanceTool({
  name: "finance.quickbooks.journal_post",
  title: "Post an approved journal to QuickBooks",
  description:
    "Post an approved journal entry to QuickBooks, read it back, compare the total, and return a receipt. Requires a prior human approval of the exact journal. Journal account values must be QuickBooks account IDs. This is a write.",
  category: "statements",
  sideEffect: "write",
  inputSchema: z.object({
    config: quickBooksConnectionSchema.optional(),
    proposalId: z.string().min(1),
    journal: normalizedJournalSchema,
  }),
  outputSchema: z.object({
    target: z.literal("quickbooks"),
    proposalId: z.string(),
    journalHash: z.string(),
    quickbooksId: z.string(),
    syncToken: z.string(),
    totalAmt: z.number(),
    readBackTotal: z.number(),
    receiptHash: z.string(),
    status: z.literal("posted"),
  }),
  async run(input) {
    await store.verify(input.proposalId, { journal: input.journal });
    const client = createQuickBooksClient(quickBooksConfigFromEnv(input.config ?? quickBooksConnectionFromEnv()));
    const journalHash = await sha256(input.journal);
    const posted = await client.createJournalEntry({
      date: input.journal.date,
      memo: `${input.journal.memo} [${input.proposalId}]`,
      docNumber: input.proposalId,
      currency: input.journal.currency,
      lines: input.journal.lines.map((line) => ({
        accountId: line.account,
        amount: line.debit > 0 ? line.debit : line.credit,
        postingType: line.debit > 0 ? "Debit" : "Credit",
        description: line.description ?? line.accountName,
      })),
    });
    const readBack = await client.getJournalEntry(posted.id);
    if (Math.abs(readBack.totalAmt - input.journal.totals.debit) > 0.01) {
      throw new Error(`QuickBooks read-back total ${readBack.totalAmt} does not match approved total ${input.journal.totals.debit}.`);
    }
    const committed = await store.markCommitted(input.proposalId);
    return {
      target: "quickbooks",
      proposalId: input.proposalId,
      journalHash,
      quickbooksId: posted.id,
      syncToken: readBack.syncToken,
      totalAmt: posted.totalAmt,
      readBackTotal: readBack.totalAmt,
      receiptHash: await sha256({
        proposalId: input.proposalId,
        journalHash,
        quickbooksId: posted.id,
        totalAmt: readBack.totalAmt,
        approvedBy: committed.approvedBy,
        committedAt: committed.committedAt,
      }),
      status: "posted",
    };
  },
});

const voidJournalTool = defineFinanceTool({
  name: "finance.quickbooks.journal_void",
  title: "Void a QuickBooks journal entry",
  description: "Void a posted QuickBooks journal entry and return a receipt. This is a write.",
  category: "statements",
  sideEffect: "write",
  inputSchema: z.object({
    config: quickBooksConnectionSchema.optional(),
    id: z.string().min(1),
    syncToken: z.string().optional(),
  }),
  outputSchema: z.object({
    target: z.literal("quickbooks"),
    quickbooksId: z.string(),
    syncToken: z.string(),
    status: z.literal("voided"),
    receiptHash: z.string(),
  }),
  async run(input) {
    const client = createQuickBooksClient(quickBooksConfigFromEnv(input.config ?? quickBooksConnectionFromEnv()));
    const current = input.syncToken ? { id: input.id, syncToken: input.syncToken } : await client.getJournalEntry(input.id);
    const voided = await client.voidJournalEntry({ id: current.id, syncToken: current.syncToken });
    return {
      target: "quickbooks",
      quickbooksId: voided.id,
      syncToken: voided.syncToken,
      status: "voided",
      receiptHash: await sha256({ id: voided.id, syncToken: voided.syncToken, operation: "void" }),
    };
  },
});

return [postJournalTool, voidJournalTool];
}

export const quickBooksJournalTools = createQuickBooksJournalTools();
