import type { ApprovalStore } from "../approvals";
import { sha256 } from "../hash";
import type { JournalInput, NormalizedJournal } from "./types";
import { validateJournal } from "./validate";

export type JournalProposalResult =
  | { ok: true; journal: NormalizedJournal; proposalId: string; payloadHash: string }
  | { ok: false; errors: string[] };

export type JournalCommitReceipt = {
  proposalId: string;
  payloadHash: string;
  decisionHash: string | undefined;
  journalHash: string;
  approvedBy: string;
  committedAt: string;
  target: "local";
  status: "committed";
  note: string;
};

export async function proposeJournal(
  store: ApprovalStore,
  input: JournalInput,
  proposedBy: string,
): Promise<JournalProposalResult> {
  const validation = validateJournal(input);
  if (!validation.ok || !validation.journal) return { ok: false, errors: validation.errors };
  const payload = { journal: validation.journal };
  const proposal = await store.propose({
    action: "journal.post",
    summary: `Post ${validation.journal.entity} ${validation.journal.period} journal: ${validation.journal.memo}`,
    payload,
    proposedBy,
  });
  return { ok: true, journal: validation.journal, proposalId: proposal.id, payloadHash: proposal.payloadHash };
}

export async function approveJournal(store: ApprovalStore, proposalId: string, approver: string) {
  return store.approve(proposalId, approver);
}

/** Local commit only. No ERP write until the connector write path is approved. */
export async function commitJournal(
  store: ApprovalStore,
  proposalId: string,
  journal: NormalizedJournal,
): Promise<JournalCommitReceipt> {
  const proposal = await store.verify(proposalId, { journal });
  const committed = store.markCommitted(proposalId);
  return {
    proposalId,
    payloadHash: committed.payloadHash,
    decisionHash: committed.decisionHash,
    journalHash: await sha256(journal),
    approvedBy: committed.approvedBy ?? "",
    committedAt: committed.committedAt ?? "",
    target: "local",
    status: "committed",
    note: "Committed locally to the evidence rail. ERP posting requires an approved connector write.",
  };
}
