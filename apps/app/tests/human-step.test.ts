import { describe, expect, test } from "bun:test";
import { hashFlow, resumeFlow, runFlow, type FlowDefinition } from "../src/finance/flows";
import { MemoryFlowApprovalStore } from "../src/finance/flows/approvals";
import { createFinanceToolRegistry } from "../src/finance/tools";

describe("human flow steps", () => {
  test("pauses for a person and resumes after approval", async () => {
    const approvals = new MemoryFlowApprovalStore();
    const { MemoryFlowRunStateStore } = await import("../src/finance/flows/store");
    const stateStore = new MemoryFlowRunStateStore();
    const registry = createFinanceToolRegistry({ flowApprovalStore: approvals });
    const flow: FlowDefinition = {
      schemaVersion: 1, id: "human-step", name: "Human step", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
      inputSlots: [],
      steps: [{ id: "handoff", op: "human.step", approval: { action: "human.step", summary: "Complete sign-in" }, input: { prompt: "Sign in to the ERP" } }],
    };
    const frozen = { ...flow, frozenHash: await hashFlow(flow) };
    const paused = await runFlow(frozen, {}, { tools: registry, approvals, stateStore, randomId: () => "human" });
    expect(paused.status).toBe("paused");
    const saved = await stateStore.get(paused.paused!.runId!);
    expect(saved?.pending).toBeTruthy();
    await approvals.approve(paused.paused!.approvalId!, "reviewer");
    const resumed = await resumeFlow(saved!, paused.paused!.approvalId!, { tools: registry, approvals, stateStore });
    expect(resumed.status).toBe("ok");
  });
});
