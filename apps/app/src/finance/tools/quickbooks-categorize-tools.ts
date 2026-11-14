import { z } from "zod";

import {
  createQuickBooksClient,
  quickBooksConfigFromEnv,
  quickBooksConnectionFromEnv,
  type QuickBooksRecategorizableEntity,
  type QuickBooksTransactionRecord,
} from "../connectors/quickbooks";
import { sha256 } from "../hash";
import { approvalProposalSchema } from "../journal/schema";
import { journalApprovalStore } from "../journal/store";
import { AGENT_PROPOSER } from "./journal-tools";
import { quickBooksConnectionSchema } from "./schemas";
import { defineFinanceTool } from "./registry";
import type { ApprovalStoreLike } from "../approvals";

const entitySchema = z.enum(["Purchase", "Deposit"]);

/** The key under which each entity keeps the detail (and so the account) of a line. */
const LINE_DETAIL_KEY: Record<QuickBooksRecategorizableEntity, string> = {
  Purchase: "AccountBasedExpenseLineDetail",
  Deposit: "DepositLineDetail",
};

type LineDetail = { AccountRef?: { value?: string; name?: string } };

function lineDetail(entity: QuickBooksRecategorizableEntity, line: Record<string, unknown>): LineDetail | undefined {
  const detail = line[LINE_DETAIL_KEY[entity]];
  return detail && typeof detail === "object" ? (detail as LineDetail) : undefined;
}

/** One line whose account the approver is asked to change. Everything needed to review it is in the approved payload. */
const changeSchema = z.object({
  lineId: z.string(),
  amount: z.number(),
  description: z.string().optional(),
  fromAccountId: z.string(),
  fromAccountName: z.string(),
  toAccountId: z.string(),
  toAccountName: z.string(),
});

export const recategorizationPlanSchema = z.object({
  entity: entitySchema,
  id: z.string(),
  /** The version of the transaction the approver saw. Applying to a newer version is refused. */
  syncToken: z.string(),
  txnDate: z.string(),
  totalAmt: z.number(),
  changes: z.array(changeSchema).min(1),
});

export type RecategorizationPlan = z.infer<typeof recategorizationPlanSchema>;

const receiptSchema = z.object({
  target: z.literal("quickbooks"),
  proposalId: z.string(),
  entity: entitySchema,
  quickbooksId: z.string(),
  syncToken: z.string(),
  linesChanged: z.number(),
  totalAmt: z.number(),
  receiptHash: z.string(),
  status: z.literal("recategorized"),
});

export function createQuickBooksCategorizeTools(store: ApprovalStoreLike = journalApprovalStore) {
  const clientFor = (config: z.infer<typeof quickBooksConnectionSchema> | undefined) =>
    createQuickBooksClient(quickBooksConfigFromEnv(config ?? quickBooksConnectionFromEnv()));

  const proposeTool = defineFinanceTool({
    name: "finance.quickbooks.recategorize_propose",
    title: "Propose recategorising QuickBooks transaction lines",
    description:
      "Read a QuickBooks Purchase or Deposit and open a hash-bound approval proposal to move chosen lines to other accounts. Lines are named by line id and accounts by QuickBooks account id (read both from finance.quickbooks.transactions and finance.quickbooks.accounts). Every problem is reported as it is; nothing is guessed or corrected. Does not change QuickBooks.",
    category: "statements",
    sideEffect: "propose",
    inputSchema: z.object({
      config: quickBooksConnectionSchema.optional(),
      entity: entitySchema,
      id: z.string().min(1),
      changes: z
        .array(z.object({ lineId: z.string().min(1), toAccountId: z.string().min(1) }))
        .min(1)
        .max(200),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      proposal: approvalProposalSchema.optional(),
      plan: recategorizationPlanSchema.optional(),
      errors: z.array(z.string()).optional(),
    }),
    async run(input) {
      const client = clientFor(input.config);
      const [transaction, accounts] = await Promise.all([
        client.getTransaction({ entity: input.entity, id: input.id }),
        client.listAccounts(),
      ]);
      const errors: string[] = [];
      const lines = transaction.Line ?? [];
      const seen = new Set<string>();
      const changes: RecategorizationPlan["changes"] = [];
      for (const change of input.changes) {
        if (seen.has(change.lineId)) {
          errors.push(`Line ${change.lineId} is listed more than once.`);
          continue;
        }
        seen.add(change.lineId);
        const line = lines.find((candidate) => String(candidate.Id) === change.lineId);
        if (!line) {
          errors.push(`${input.entity} ${input.id} has no line with id ${change.lineId}.`);
          continue;
        }
        const detail = lineDetail(input.entity, line);
        const from = detail?.AccountRef;
        if (!from?.value) {
          errors.push(`Line ${change.lineId} has no account to change (it is not an account-based line).`);
          continue;
        }
        const target = accounts.find((account) => account.id === change.toAccountId);
        if (!target) {
          errors.push(`Account ${change.toAccountId} is not an active account in this QuickBooks company.`);
          continue;
        }
        if (target.id === from.value) {
          errors.push(`Line ${change.lineId} is already on account ${target.id} (${target.fullyQualifiedName}).`);
          continue;
        }
        changes.push({
          lineId: change.lineId,
          amount: Number(line.Amount ?? 0),
          ...(line.Description ? { description: String(line.Description) } : {}),
          fromAccountId: String(from.value),
          fromAccountName: String(from.name ?? ""),
          toAccountId: target.id,
          toAccountName: target.fullyQualifiedName,
        });
      }
      if (errors.length > 0) return { ok: false, errors };
      const plan: RecategorizationPlan = {
        entity: input.entity,
        id: String(transaction.Id),
        syncToken: String(transaction.SyncToken),
        txnDate: String(transaction.TxnDate ?? ""),
        totalAmt: Number(transaction.TotalAmt ?? 0),
        changes,
      };
      const proposal = await store.propose({
        action: "quickbooks.recategorize",
        summary: `Recategorise ${changes.length} line${changes.length === 1 ? "" : "s"} on ${input.entity} ${plan.id} (${plan.txnDate}): ${changes
          .map((change) => `${change.amount} from ${change.fromAccountName || change.fromAccountId} to ${change.toAccountName}`)
          .join("; ")}`,
        payload: { plan },
        proposedBy: AGENT_PROPOSER,
      });
      return { ok: true, proposal, plan };
    },
  });

  const applyTool = defineFinanceTool({
    name: "finance.quickbooks.recategorize_apply",
    title: "Apply an approved recategorisation in QuickBooks",
    description:
      "Apply an approved recategorisation: check the approval matches the exact plan, refuse if the transaction changed since it was proposed or a line is no longer on the account that was approved, update QuickBooks, read it back, confirm the total and every line, and return a receipt. Amounts never change. This is a write.",
    category: "statements",
    sideEffect: "write",
    inputSchema: z.object({
      config: quickBooksConnectionSchema.optional(),
      proposalId: z.string().min(1),
      plan: recategorizationPlanSchema,
    }),
    outputSchema: receiptSchema,
    async run(input) {
      await store.verify(input.proposalId, { plan: input.plan });
      const client = clientFor(input.config);
      const { plan } = input;
      const current = await client.getTransaction({ entity: plan.entity, id: plan.id });
      if (String(current.SyncToken) !== plan.syncToken) {
        throw new Error(
          `${plan.entity} ${plan.id} changed in QuickBooks after it was proposed (version ${plan.syncToken}, now ${current.SyncToken}). Propose the change again.`,
        );
      }
      const body = structuredClone(current) as QuickBooksTransactionRecord;
      for (const change of plan.changes) {
        const line = (body.Line ?? []).find((candidate) => String(candidate.Id) === change.lineId);
        const detail = line ? lineDetail(plan.entity, line) : undefined;
        if (!detail?.AccountRef || String(detail.AccountRef.value) !== change.fromAccountId) {
          throw new Error(
            `Line ${change.lineId} is no longer on account ${change.fromAccountId}, so the approved change does not apply. Propose it again.`,
          );
        }
        detail.AccountRef = { value: change.toAccountId, name: change.toAccountName };
      }
      const updated = await client.updateTransaction({ entity: plan.entity, body });
      const readBack = await client.getTransaction({ entity: plan.entity, id: plan.id });
      const mismatches: string[] = [];
      if (Math.abs(Number(readBack.TotalAmt ?? 0) - plan.totalAmt) > 0.01) {
        mismatches.push(`total is ${readBack.TotalAmt}, approved ${plan.totalAmt}`);
      }
      if ((readBack.Line ?? []).length !== (current.Line ?? []).length) mismatches.push("the number of lines changed");
      for (const change of plan.changes) {
        const line = (readBack.Line ?? []).find((candidate) => String(candidate.Id) === change.lineId);
        const account = line ? lineDetail(plan.entity, line)?.AccountRef?.value : undefined;
        if (String(account) !== change.toAccountId) mismatches.push(`line ${change.lineId} is on account ${account}, approved ${change.toAccountId}`);
      }
      if (mismatches.length > 0) {
        throw new Error(
          `QuickBooks was updated but the read-back does not match the approval (${mismatches.join("; ")}). Check ${plan.entity} ${plan.id} in QuickBooks. The approval is not marked committed.`,
        );
      }
      const committed = await store.markCommitted(input.proposalId);
      return {
        target: "quickbooks",
        proposalId: input.proposalId,
        entity: plan.entity,
        quickbooksId: String(updated.Id),
        syncToken: String(readBack.SyncToken),
        linesChanged: plan.changes.length,
        totalAmt: Number(readBack.TotalAmt ?? 0),
        receiptHash: await sha256({
          proposalId: input.proposalId,
          plan,
          syncToken: String(readBack.SyncToken),
          approvedBy: committed.approvedBy,
          committedAt: committed.committedAt,
        }),
        status: "recategorized",
      };
    },
  });

  return [proposeTool, applyTool];
}
