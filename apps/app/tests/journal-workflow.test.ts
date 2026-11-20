import { describe, expect, test } from "bun:test";

import { ApprovalStore } from "../src/finance/approvals";
import { approveJournal, commitJournal, proposeJournal, type JournalInput } from "../src/finance/journal";

const journal: JournalInput = {
  entity: "Example Preparer",
  period: "2026-09",
  date: "2026-09-30",
  currency: "INR",
  memo: "Reclass prepaid rent",
  lines: [
    { account: "1100", debit: 50_000, credit: 0 },
    { account: "6100", debit: 0, credit: 50_000 },
  ],
};

describe("journal approval workflow", () => {
  test("proposes, refuses self-approval, approves, and commits a hash-bound receipt", async () => {
    const store = new ApprovalStore();
    const proposal = await proposeJournal(store, journal, "preparer");
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;
    await expect(approveJournal(store, proposal.proposalId, "preparer")).rejects.toMatchObject({ code: "self_approval" });
    await approveJournal(store, proposal.proposalId, "reviewer");
    const receipt = await commitJournal(store, proposal.proposalId, proposal.journal);
    expect(receipt.status).toBe("committed");
    expect(receipt.target).toBe("local");
    expect(receipt.payloadHash).toHaveLength(64);
    expect(receipt.journalHash).toHaveLength(64);
    expect(receipt.approvedBy).toBe("reviewer");
  });

  test("refuses to commit a changed journal", async () => {
    const store = new ApprovalStore();
    const proposal = await proposeJournal(store, journal, "preparer");
    if (!proposal.ok) throw new Error("proposal failed");
    await approveJournal(store, proposal.proposalId, "reviewer");
    await expect(commitJournal(store, proposal.proposalId, {
      ...proposal.journal,
      memo: "Changed after approval",
    })).rejects.toMatchObject({ code: "hash_mismatch" });
  });
});
