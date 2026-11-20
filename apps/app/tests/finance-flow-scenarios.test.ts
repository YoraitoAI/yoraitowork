import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { flowScenarioInputs, journalApprovalFlowScenario, payrollFlowScenario, revenueFlowScenario } from "../test-support/flow-scenarios";
import { hashFlow, runFlow } from "../src/finance/flows";
import { MemoryFlowApprovalStore } from "../src/finance/flows/approvals";
import { MemoryFlowRunStateStore } from "../src/finance/flows/store";

describe("flow scenario factory", () => {
  test("runs revenue and payroll flows and pauses the journal flow for approval", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-flow-scenarios-"));
    try {
      const registry = createFinanceToolRegistry();
      const inputs = flowScenarioInputs(dir);
      const revenue = revenueFlowScenario();
      const payroll = payrollFlowScenario();
      const approval = journalApprovalFlowScenario();
      const revenueRun = await runFlow({ ...revenue, frozenHash: await hashFlow(revenue) }, inputs.revenue, { tools: registry });
      const payrollRun = await runFlow({ ...payroll, frozenHash: await hashFlow(payroll) }, inputs.payroll, { tools: registry });
      const approvalRun = await runFlow(approval, inputs.approval, {
        tools: registry,
        approvals: new MemoryFlowApprovalStore(),
        stateStore: new MemoryFlowRunStateStore(),
      });
      expect(revenueRun.status).toBe("ok");
      expect(payrollRun.status).toBe("ok");
      expect(approvalRun.status).toBe("paused");
      expect(approvalRun.paused?.stepId).toBe("commit");
      expect(revenueRun.manifest?.steps).toHaveLength(8);
      expect(revenueRun.manifest?.steps.at(-1)?.stepId).toBe("workbook");
      expect(payrollRun.manifest?.steps).toHaveLength(6);
      expect(payrollRun.manifest?.steps.at(-1)?.stepId).toBe("workbook");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { createFinanceToolRegistry as createRegistryForDraft } from "../src/finance/tools";

describe("flow draft", () => {
  test("validates without saving and reports errors", async () => {
    const registry = createRegistryForDraft();
    const valid = await registry.call("finance.flow.draft", { flow: revenueFlowScenario() }) as { ok: boolean; hash: string };
    expect(valid.ok).toBe(true);
    expect(valid.hash).toHaveLength(64);
    const invalid = await registry.call("finance.flow.draft", {
      flow: { ...revenueFlowScenario(), steps: [{ id: "bad", op: "missing.op", input: {} }] },
    }) as { ok: boolean; errors: string[] };
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.join(" ")).toContain("Unknown operation");
  });
});
