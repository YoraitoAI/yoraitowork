import { z } from "zod";

export const journalLineSchema = z.object({
  account: z.string().min(1),
  accountName: z.string().optional(),
  description: z.string().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
});

export const journalInputSchema = z.object({
  entity: z.string().min(1),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().min(1),
  memo: z.string().min(1),
  lines: z.array(journalLineSchema).min(1),
  source: z.string().optional(),
});

export const normalizedJournalSchema = journalInputSchema.extend({
  totals: z.object({ debit: z.number(), credit: z.number(), difference: z.number() }),
});

export const approvalProposalSchema = z.object({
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
