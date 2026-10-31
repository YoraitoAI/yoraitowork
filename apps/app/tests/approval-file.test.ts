import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileApprovalStore } from "../src/finance/approvals/file-store";

const payload = { journalId: "je-persist", debit: 100, credit: 100 };

describe("persistent journal approvals", () => {
  test("propose, approve, verify, and commit survive a new store instance", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-journal-approvals-"));
    try {
      const first = new FileApprovalStore(dir);
      const proposal = await first.propose({ action: "journal.post", summary: "Post JE", payload, proposedBy: "preparer" });
      const second = new FileApprovalStore(dir);
      expect(await second.get(proposal.id)).toMatchObject({ status: "pending", payloadHash: proposal.payloadHash });
      await second.approve(proposal.id, "reviewer");
      const third = new FileApprovalStore(dir);
      await expect(third.verify(proposal.id, payload)).resolves.toMatchObject({ status: "approved" });
      const committed = await third.markCommitted(proposal.id);
      expect(committed.status).toBe("committed");
      expect(await new FileApprovalStore(dir).get(proposal.id)).toMatchObject({ status: "committed" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
