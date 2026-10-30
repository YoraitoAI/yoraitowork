import { z } from "zod";

import { ApprovalStore } from "../approvals";
import { approveJournal, commitJournal, proposeJournal } from "../journal";
import { defineFinanceTool } from "./registry";

const journalLineSchema = z.object({
  account: z.string().min(1),
  accountName: z.string().optional(),
  description: z.string().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
});

const journalInputSchema = z.object({
  entity: z.string().min(1),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().min(1),
  memo: z.string().min(1),
  lines: z.array(journalLineSchema).min(1),
  source: z.string().optional(),
});

const normalizedJournalSchema = journalInputSchema.extend({
  totals: z.object({ debit: z.number(), credit: z.number(), difference: z.number() }),
});

const proposalSchema = z.object({
  id: z.string(),
  action: z.string(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
  payloadHash: z.string(),
  status: z.enum(["pending", "approved", "rejected", "committed"]),
  proposedBy: z.string(),
  proposedAt: z.string(),
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
  rejectedBy: z.string().optional(),
  rejectedAt: z.string().optional(),
  committedAt: z.string().optional(),
  decisionHash: z.string().optional(),
});

const store = new ApprovalStore();

const proposeTool = defineFinanceTool({
  name: "finance.journal.propose",
  title: "Propose a journal entry",
  description:
    "Validate a balanced journal and open a hash-bound approval proposal. Does not post. Approval is refused for the proposer (four eyes).",
  category: "calculation",
  sideEffect: "propose",
  inputSchema: z.object({ journal: journalInputSchema, proposedBy: z.string().min(1) }),
  outputSchema: z.object({
    ok: z.boolean(),
    proposal: proposalSchema.optional(),
    journal: normalizedJournalSchema.optional(),
    errors: z.array(z.string()).optional(),
  }),
  async run(input) {
    const result = await proposeJournal(store, input.journal, input.proposedBy);
    if (!result.ok) return { ok: false, errors: result.errors };
    const proposal = store.get(result.proposalId);
    return { ok: true, proposal: proposal ?? undefined, journal: result.journal };
  },
});

const approveTool = defineFinanceTool({
  name: "finance.journal.approve",
  title: "Approve a journal entry",
  description: "Approve a pending journal proposal. The proposer cannot approve their own entry.",
  category: "calculation",
  sideEffect: "write",
  inputSchema: z.object({ proposalId: z.string().min(1), approver: z.string().min(1) }),
  outputSchema: proposalSchema,
  async run(input) {
    return approveJournal(store, input.proposalId, input.approver);
  },
});

const commitTool = defineFinanceTool({
  name: "finance.journal.commit",
  title: "Commit an approved journal locally",
  description:
    "Verify the approved payload and commit a local receipt. This does not post to an ERP; QuickBooks/Xero posting is a separate approved write path.",
  category: "calculation",
  sideEffect: "write",
  inputSchema: z.object({ proposalId: z.string().min(1), journal: normalizedJournalSchema }),
  outputSchema: z.object({
    proposalId: z.string(),
    payloadHash: z.string(),
    decisionHash: z.string().optional(),
    journalHash: z.string(),
    approvedBy: z.string(),
    committedAt: z.string(),
    target: z.literal("local"),
    status: z.literal("committed"),
    note: z.string(),
  }),
  async run(input) {
    return commitJournal(store, input.proposalId, input.journal);
  },
});

const listTool = defineFinanceTool({
  name: "finance.journal.list",
  title: "List journal proposals",
  description: "List journal approval proposals in this engine session.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: z.object({}),
  outputSchema: z.array(proposalSchema),
  async run() {
    return store.list();
  },
});

export const journalTools = [proposeTool, approveTool, commitTool, listTool];
