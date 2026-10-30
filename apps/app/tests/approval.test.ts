import { describe, expect, test } from "bun:test";

import { ApprovalError, ApprovalStore } from "../src/finance/approvals";

const payload = { journalId: "je-1", debit: 100, credit: 100 };

describe("approval rail", () => {
  test("binds approval to the exact payload and enforces four eyes", async () => {
    const store = new ApprovalStore();
    const proposal = await store.propose({ action: "journal.post", summary: "Post JE-1", payload, proposedBy: "preparer" });
    expect(proposal.status).toBe("pending");
    expect(proposal.payloadHash).toHaveLength(64);
    await expect(store.approve(proposal.id, "preparer")).rejects.toMatchObject({ code: "self_approval" });
    const approved = await store.approve(proposal.id, "reviewer", "2026-10-31T00:00:00.000Z");
    expect(approved.status).toBe("approved");
    expect(approved.decisionHash).toHaveLength(64);
    await expect(store.verify(proposal.id, { ...payload, debit: 101 })).rejects.toMatchObject({ code: "hash_mismatch" });
    await expect(store.verify(proposal.id, payload)).resolves.toMatchObject({ status: "approved" });
  });

  test("rejects, blocks double decisions, and commits once", async () => {
    const store = new ApprovalStore();
    const first = await store.propose({ action: "journal.post", summary: "JE", payload, proposedBy: "preparer" });
    const rejected = store.reject(first.id, "reviewer");
    expect(rejected.status).toBe("rejected");
    expect(() => store.markCommitted(first.id)).toThrow(ApprovalError);

    const second = await store.propose({ action: "journal.post", summary: "JE", payload, proposedBy: "preparer" });
    await store.approve(second.id, "reviewer");
    await expect(store.approve(second.id, "reviewer")).rejects.toMatchObject({ code: "not_pending" });
    expect(store.markCommitted(second.id).status).toBe("committed");
  });
});
