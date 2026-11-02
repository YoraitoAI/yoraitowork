import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canAudit, canPrepare, canReview } from "../src/finance/actor";
import { FileApprovalStore } from "../src/finance/approvals/file-store";

const saved = Object.fromEntries(["YORAITO_ACTOR_ID", "YORAITO_ACTOR_NAME", "YORAITO_ACTOR_ROLES", "YORAITO_ACTOR_SIGNING_KEY"].map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});

describe("local actor roles and signed approvals", () => {
  test("maps roles to preparation, review, and audit permissions", () => {
    expect(canPrepare({ roles: ["preparer"] })).toBe(true);
    expect(canReview({ roles: ["preparer"] })).toBe(false);
    expect(canReview({ roles: ["reviewer"] })).toBe(true);
    expect(canReview({ roles: ["admin"] })).toBe(true);
    expect(canAudit({ roles: ["auditor"] })).toBe(true);
  });

  test("signs a reviewer decision and records the actor role", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-actor-"));
    process.env.YORAITO_ACTOR_ID = "local:vikash";
    process.env.YORAITO_ACTOR_NAME = "vikash";
    process.env.YORAITO_ACTOR_ROLES = "admin,reviewer";
    process.env.YORAITO_ACTOR_SIGNING_KEY = Buffer.alloc(32, 7).toString("base64");
    try {
      const store = new FileApprovalStore(dir);
      const proposal = await store.propose({ action: "journal.post", summary: "Post journal", payload: { amount: 10 }, proposedBy: "agent" });
      const approved = await store.approve(proposal.id, "someone-else");
      expect(approved.approvedBy).toBe("vikash");
      expect(approved.approvedById).toBe("local:vikash");
      expect(approved.approvedRole).toBe("reviewer");
      expect(approved.decisionSignature).toHaveLength(64);
      expect(approved.decisionHash).toHaveLength(64);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("refuses approval without the reviewer role", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-actor-"));
    process.env.YORAITO_ACTOR_ID = "local:preparer";
    process.env.YORAITO_ACTOR_NAME = "preparer";
    process.env.YORAITO_ACTOR_ROLES = "preparer";
    process.env.YORAITO_ACTOR_SIGNING_KEY = Buffer.alloc(32, 1).toString("base64");
    try {
      const store = new FileApprovalStore(dir);
      const proposal = await store.propose({ action: "journal.post", summary: "Post journal", payload: { amount: 10 }, proposedBy: "agent" });
      await expect(store.approve(proposal.id, "preparer")).rejects.toThrow("reviewer role");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
