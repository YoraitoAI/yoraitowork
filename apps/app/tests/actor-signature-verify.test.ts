import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signDecision } from "../src/finance/actor/signature";
import { FileFlowApprovalStore } from "../src/finance/flows/approvals";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { MemoryFlowLedger } from "../src/finance/flows/ledger";

const saved = process.env.YORAITO_ACTOR_SIGNING_KEY;
afterEach(() => { if (saved === undefined) delete process.env.YORAITO_ACTOR_SIGNING_KEY; else process.env.YORAITO_ACTOR_SIGNING_KEY = saved; });

describe("signed approval verification", () => {
  test("verifies a role-bound HMAC signature in the evidence rail", async () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    process.env.YORAITO_ACTOR_SIGNING_KEY = key;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-signature-"));
    try {
      const payloadHash = "a".repeat(64);
      const at = "2026-11-02T00:00:00.000Z";
      const signature = await signDecision(key, { approval: payloadHash, actorId: "local:reviewer", role: "reviewer", at, decision: "approved" });
      writeFileSync(join(dir, "fap_test.json"), JSON.stringify({
        id: "fap_test", runId: "run_test", stepId: "commit", action: "journal.commit", summary: "Commit", payload: {},
        payloadHash, status: "approved", proposedBy: "agent", proposedAt: at, approvedBy: "Reviewer", approvedById: "local:reviewer",
        approvedRole: "reviewer", approvedAt: at, decisionHash: "b".repeat(64), decisionSignature: signature,
      }));
      const approvals = new FileFlowApprovalStore(dir);
      const ledger = new MemoryFlowLedger();
      const registry = createFinanceToolRegistry({ flowApprovalStore: approvals, flowLedger: ledger });
      const verified = await registry.call("finance.flow.verify", {}) as { signaturesOk?: boolean; signed?: number };
      expect(verified.signed).toBe(1);
      expect(verified.signaturesOk).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("rejects a changed signed decision", async () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    process.env.YORAITO_ACTOR_SIGNING_KEY = key;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-signature-"));
    try {
      const at = "2026-11-02T00:00:00.000Z";
      writeFileSync(join(dir, "fap_bad.json"), JSON.stringify({
        id: "fap_bad", runId: "run_test", stepId: "commit", action: "journal.commit", summary: "Commit", payload: {},
        payloadHash: "a".repeat(64), status: "approved", proposedBy: "agent", proposedAt: at, approvedBy: "Reviewer", approvedById: "local:reviewer",
        approvedRole: "reviewer", approvedAt: at, decisionHash: "b".repeat(64), decisionSignature: "0".repeat(64),
      }));
      const registry = createFinanceToolRegistry({ flowApprovalStore: new FileFlowApprovalStore(dir), flowLedger: new MemoryFlowLedger() });
      const verified = await registry.call("finance.flow.verify", {}) as { signaturesOk?: boolean };
      expect(verified.signaturesOk).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("a genuine signature checked where the key is not held is unverifiable, not failed", async () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const dir = mkdtempSync(join(tmpdir(), "yoraito-signature-"));
    try {
      const payloadHash = "a".repeat(64);
      const at = "2026-11-02T00:00:00.000Z";
      const signature = await signDecision(key, { approval: payloadHash, actorId: "local:reviewer", role: "reviewer", at, decision: "approved" });
      writeFileSync(join(dir, "fap_ok.json"), JSON.stringify({
        id: "fap_ok", runId: "run_test", stepId: "commit", action: "journal.commit", summary: "Commit", payload: {},
        payloadHash, status: "approved", proposedBy: "agent", proposedAt: at, approvedBy: "Reviewer", approvedById: "local:reviewer",
        approvedRole: "reviewer", approvedAt: at, decisionHash: "b".repeat(64), decisionSignature: signature,
      }));
      const registry = createFinanceToolRegistry({ flowApprovalStore: new FileFlowApprovalStore(dir), flowLedger: new MemoryFlowLedger() });
      type Verified = { ok: boolean; signed?: number; signaturesOk?: boolean; signatureCheck?: string; signatureNote?: string };

      // The process the agent's engine starts does not hold the key.
      delete process.env.YORAITO_ACTOR_SIGNING_KEY;
      const without = await registry.call("finance.flow.verify", {}) as Verified;
      expect(without.signed).toBe(1);
      expect(without.signatureCheck).toBe("unverifiable");
      expect(without.signaturesOk).toBeUndefined();
      expect(without.signatureNote).toContain("not a failed check");

      // The same approval, checked where the key is held, verifies.
      process.env.YORAITO_ACTOR_SIGNING_KEY = key;
      const withKey = await registry.call("finance.flow.verify", {}) as Verified;
      expect(withKey.signatureCheck).toBe("verified");
      expect(withKey.signaturesOk).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a bad signature is still reported as invalid when the key is held", async () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    process.env.YORAITO_ACTOR_SIGNING_KEY = key;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-signature-"));
    try {
      const at = "2026-11-02T00:00:00.000Z";
      writeFileSync(join(dir, "fap_bad2.json"), JSON.stringify({
        id: "fap_bad2", runId: "run_test", stepId: "commit", action: "journal.commit", summary: "Commit", payload: {},
        payloadHash: "a".repeat(64), status: "approved", proposedBy: "agent", proposedAt: at, approvedBy: "Reviewer", approvedById: "local:reviewer",
        approvedRole: "reviewer", approvedAt: at, decisionHash: "b".repeat(64), decisionSignature: "0".repeat(64),
      }));
      const registry = createFinanceToolRegistry({ flowApprovalStore: new FileFlowApprovalStore(dir), flowLedger: new MemoryFlowLedger() });
      const verified = await registry.call("finance.flow.verify", {}) as { signaturesOk?: boolean; signatureCheck?: string };
      expect(verified.signatureCheck).toBe("invalid");
      expect(verified.signaturesOk).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
