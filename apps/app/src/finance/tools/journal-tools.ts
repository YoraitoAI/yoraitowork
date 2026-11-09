import { z } from "zod";

import { approveJournal, commitJournal, proposeJournal } from "../journal";
import { approvalProposalSchema, journalInputSchema, normalizedJournalSchema } from "../journal/schema";
import { journalApprovalStore } from "../journal/store";
import { defineFinanceTool } from "./registry";
import type { ApprovalStoreLike } from "../approvals";
import { verifyDecision } from "../actor/signature";
import { actorFromEnv } from "../actor";

/** Who an entry is recorded as proposed by when a model prepared it. Never text the model chose. */
export const AGENT_PROPOSER = "agent";

export function createJournalTools(store: ApprovalStoreLike = journalApprovalStore) {
const proposeTool = defineFinanceTool({
  name: "finance.journal.propose",
  title: "Propose a journal entry",
  description:
    "Validate a balanced journal and open a hash-bound approval proposal for the user to review. Does not post. The entry is recorded as proposed by the agent, whatever name is passed; the signed-in user approves it in the app.",
  category: "calculation",
  sideEffect: "propose",
  // proposedBy is accepted for older callers and ignored: the proposer is the agent, not a name the model picked.
  inputSchema: z.object({ journal: journalInputSchema, proposedBy: z.string().optional() }),
  outputSchema: z.object({
    ok: z.boolean(),
    proposal: approvalProposalSchema.optional(),
    journal: normalizedJournalSchema.optional(),
    errors: z.array(z.string()).optional(),
  }),
  async run(input) {
    const result = await proposeJournal(store, input.journal, AGENT_PROPOSER);
    if (!result.ok) return { ok: false, errors: result.errors };
    const proposal = await store.get(result.proposalId);
    return { ok: true, proposal: proposal ?? undefined, journal: result.journal };
  },
});

const proposeAsUserTool = defineFinanceTool({
  name: "finance.journal.propose_as_user",
  title: "Propose a journal entry as the signed-in user",
  description: "Open a journal proposal recorded under the signed-in user's identity. Used by the app's own entry form.",
  category: "calculation",
  sideEffect: "propose",
  // Offered to a model this would let it file entries under the user's name. The app's form opts in by name.
  exposure: "internal",
  inputSchema: z.object({ journal: journalInputSchema }),
  outputSchema: z.object({
    ok: z.boolean(),
    proposal: approvalProposalSchema.optional(),
    journal: normalizedJournalSchema.optional(),
    errors: z.array(z.string()).optional(),
  }),
  async run(input) {
    const actor = actorFromEnv();
    if (!actor) throw new Error("No signed-in user is configured, so the entry cannot be recorded under one.");
    const result = await proposeJournal(store, input.journal, actor.id);
    if (!result.ok) return { ok: false, errors: result.errors };
    const proposal = await store.get(result.proposalId);
    return { ok: true, proposal: proposal ?? undefined, journal: result.journal };
  },
});

const approveTool = defineFinanceTool({
  name: "finance.journal.approve",
  title: "Approve a journal entry",
  description: "Approve a pending journal proposal. The proposer cannot approve their own entry.",
  category: "calculation",
  sideEffect: "write",
  // Approval is a human decision. Offered to a model, `approver` is free text and the approval is signed with the
  // app user's identity, so an agent could approve its own proposal as someone else. Humans approve through the app.
  exposure: "internal",
  inputSchema: z.object({ proposalId: z.string().min(1), approver: z.string().min(1) }),
  outputSchema: approvalProposalSchema,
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

const verifyTool = defineFinanceTool({
  name: "finance.journal.verify_approval",
  title: "Verify a journal approval signature",
  description: "Verify the reviewer role and HMAC signature bound to an approved journal payload. Read-only.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: z.object({ proposalId: z.string().min(1) }),
  outputSchema: z.object({ ok: z.boolean(), reason: z.string().optional(), approvedBy: z.string().optional(), approvedRole: z.string().optional(), signature: z.string().optional() }),
  async run(input) {
    const proposal = await store.get(input.proposalId);
    if (!proposal) return { ok: false, reason: "not_found" };
    if (proposal.status !== "approved" && proposal.status !== "committed") return { ok: false, reason: "not_approved" };
    if (!proposal.decisionSignature) return { ok: false, reason: "unsigned" };
    if (proposal.approvedRole !== "reviewer" && proposal.approvedRole !== "admin") return { ok: false, reason: "role" };
    const key = process.env.YORAITO_ACTOR_SIGNING_KEY?.trim();
    if (!key) return { ok: false, reason: "no_key" };
    const valid = await verifyDecision(key, {
      proposal: proposal.payloadHash,
      action: proposal.action,
      actorId: proposal.approvedById ?? proposal.approvedBy,
      role: proposal.approvedRole,
      at: proposal.approvedAt,
      decision: "approved",
    }, proposal.decisionSignature);
    return { ok: valid, ...(valid ? {} : { reason: "signature" }), approvedBy: proposal.approvedBy, approvedRole: proposal.approvedRole, signature: proposal.decisionSignature };
  },
});

const listTool = defineFinanceTool({
  name: "finance.journal.list",
  title: "List journal proposals",
  description: "List journal approval proposals in this engine session.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: z.object({}),
  outputSchema: z.array(approvalProposalSchema),
  async run() {
    return store.list();
  },
});

return [proposeTool, proposeAsUserTool, approveTool, commitTool, listTool, verifyTool];
}

export const journalTools = createJournalTools();
