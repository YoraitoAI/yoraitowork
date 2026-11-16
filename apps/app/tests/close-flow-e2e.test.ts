import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openXlsxWorkbook } from "@openwork/workbook";

import { ApprovalStore } from "../src/finance/approvals";
import { resetQuickBooksSessions } from "../src/finance/connectors/quickbooks/client";
import { MemoryFlowApprovalStore } from "../src/finance/flows/approvals";
import { resumeFlow, runFlow } from "../src/finance/flows";
import type { FlowDefinition } from "../src/finance/flows";
import { MemoryFlowRunStateStore } from "../src/finance/flows/store";
import { createFinanceToolRegistry } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeCloud } from "../test-support/fake-cloud.mjs";
// @ts-expect-error — plain ESM test helper.
import { startFakeQuickBooks } from "../test-support/fake-quickbooks.mjs";

/**
 * A month-end close, built the way the assistant would build it (flow steps wired together with {{steps...}}), and run through the
 * real flow engine against fake QuickBooks and OneDrive servers. It is the closest check available without a real company,
 * and checks the pieces work together: that one step's output is accepted as the next step's input.
 */
const env = ["YORAITO_QB_CLIENT_ID", "YORAITO_QB_CLIENT_SECRET", "YORAITO_QB_REFRESH_TOKEN", "YORAITO_QB_REALM_ID", "YORAITO_QB_API_BASE_URL", "YORAITO_QB_OAUTH_BASE_URL",
  "YORAITO_MICROSOFT_CLIENT_ID", "YORAITO_MICROSOFT_CLIENT_SECRET", "YORAITO_MICROSOFT_REFRESH_TOKEN", "YORAITO_MICROSOFT_TOKEN_URL", "YORAITO_MICROSOFT_API_BASE"];
const saved = Object.fromEntries(env.map((key) => [key, process.env[key]]));

let qb: Awaited<ReturnType<typeof startFakeQuickBooks>>;
let cloud: Awaited<ReturnType<typeof startFakeCloud>>;
let dir: string;

beforeEach(async () => {
  resetQuickBooksSessions();
  qb = await startFakeQuickBooks({ port: 0 });
  cloud = await startFakeCloud({ port: 0 });
  dir = mkdtempSync(join(tmpdir(), "yoraito-close-"));
  Object.assign(process.env, {
    YORAITO_QB_CLIENT_ID: "client", YORAITO_QB_CLIENT_SECRET: "secret", YORAITO_QB_REFRESH_TOKEN: "refresh", YORAITO_QB_REALM_ID: "realm-1",
    YORAITO_QB_API_BASE_URL: `${qb.url}/v3`, YORAITO_QB_OAUTH_BASE_URL: `${qb.url}/oauth2/v1/tokens/bearer`,
    YORAITO_MICROSOFT_CLIENT_ID: "mid", YORAITO_MICROSOFT_CLIENT_SECRET: "msecret", YORAITO_MICROSOFT_REFRESH_TOKEN: "mrefresh",
    YORAITO_MICROSOFT_TOKEN_URL: `${cloud.url}/token`, YORAITO_MICROSOFT_API_BASE: `${cloud.url}/graph`,
  });
});
afterEach(async () => {
  await qb.close();
  await cloud.close();
  rmSync(dir, { recursive: true, force: true });
  for (const key of env) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const base = { schemaVersion: 1 as const, version: 1, createdAt: "2026-03-05T00:00:00.000Z" };

const reportingFlow: FlowDefinition = {
  ...base,
  id: "feb-close-reporting",
  name: "February close: cross-check and reporting pack",
  inputSlots: [
    { name: "start", label: "Period start", required: true },
    { name: "end", label: "Period end", required: true },
    { name: "packPath", label: "Pack file (.xlsx)", required: true },
  ],
  steps: [
    { id: "tb", op: "finance.quickbooks.trial_balance", input: { start: "{{inputs.start}}", end: "{{inputs.end}}" } },
    { id: "tb_balances", op: "check.trial_balance", needs: ["tb"], input: { label: "February trial balance", report: "{{steps.tb.data}}" } },
    { id: "pl", op: "finance.quickbooks.profit_loss", input: { start: "{{inputs.start}}", end: "{{inputs.end}}" } },
    {
      id: "pack", op: "report.statements", needs: ["tb_balances", "pl"],
      input: {
        path: "{{inputs.packPath}}", title: "February 2026 close pack", entity: "Elite Research", period: "February 2026", preparedBy: "design partner",
        statements: [
          { title: "Trial balance", quickbooks: "{{steps.tb.data}}" },
          { title: "Profit and loss", quickbooks: "{{steps.pl.data}}" },
        ],
      },
    },
    { id: "archive", op: "finance.drive.upload", needs: ["pack"], approval: { action: "drive.upload", summary: "Archive the close pack to OneDrive" }, input: { connection: { provider: "microsoft" }, path: "{{steps.pack.path}}", folder: "Elite Research/2026-02" } },
  ],
  outputs: [{ name: "pack", from: "steps.pack" }, { name: "archived", from: "steps.archive" }],
};

const recategorizeFlow: FlowDefinition = {
  ...base,
  id: "feb-recategorize",
  name: "Recategorise uncategorised expenses",
  inputSlots: [
    { name: "purchaseId", label: "QuickBooks purchase id", required: true },
    { name: "lineId", label: "Line id", required: true },
    { name: "toAccountId", label: "Target account id", required: true },
  ],
  steps: [
    {
      id: "propose", op: "finance.quickbooks.recategorize_propose",
      input: { entity: "Purchase", id: "{{inputs.purchaseId}}", changes: [{ lineId: "{{inputs.lineId}}", toAccountId: "{{inputs.toAccountId}}" }] },
    },
    {
      id: "apply", op: "finance.quickbooks.recategorize_apply", needs: ["propose"],
      approval: { action: "quickbooks.recategorize", summary: "Apply the approved recategorisation in QuickBooks" },
      input: { proposalId: "{{steps.propose.proposal.id}}", plan: "{{steps.propose.plan}}" },
    },
  ],
  outputs: [{ name: "receipt", from: "steps.apply" }],
};

describe("a close run through the flow engine", () => {
  test("both flows are accepted when a person saves them", async () => {
    const registry = createFinanceToolRegistry();
    for (const flow of [reportingFlow, recategorizeFlow]) {
      const draft = await registry.call("finance.flow.draft", { flow }) as { ok: boolean; errors?: string[] };
      expect(draft.errors ?? []).toEqual([]);
      expect(draft.ok).toBe(true);
    }
  });

  test("cross-check, formatted Excel pack and archive: each step feeds the next", async () => {
    const registry = createFinanceToolRegistry();
    const stateStore = new MemoryFlowRunStateStore();
    const approvals = new MemoryFlowApprovalStore();
    const packPath = join(dir, "Feb 2026 close pack.xlsx");
    const first = await runFlow(reportingFlow, { start: "2026-02-01", end: "2026-02-28", packPath }, { tools: registry, stateStore, approvals, randomId: () => "report" });
    expect(first.error ?? null).toBeNull();
    // The pack is written, then the flow waits: uploading is a write, and the engine refuses a write step with no approval gate.
    expect(first.status).toBe("paused");
    expect(first.paused?.stepId).toBe("archive");
    expect(cloud.state.uploads.size).toBe(0);
    await approvals.approve(first.paused!.approvalId!, "reviewer");
    const run = await resumeFlow((await stateStore.get("run_report"))!, first.paused!.approvalId!, { tools: registry, stateStore, approvals });
    expect(run.error ?? null).toBeNull();
    expect(run.status).toBe("ok");
    const order = run.manifest?.steps.map((step) => step.stepId) ?? [];
    expect([...order].sort()).toEqual(["archive", "pack", "pl", "tb", "tb_balances"]);
    // The check ran before the pack was written, and the pack before it was archived.
    expect(order.indexOf("tb_balances")).toBeLessThan(order.indexOf("pack"));
    expect(order.indexOf("pack")).toBeLessThan(order.indexOf("archive"));

    // The pack is a real workbook holding the QuickBooks figures.
    const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(packPath)));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Trial balance", "Profit and loss"]);
    const pl = await workbook.readSheet(workbook.sheets[2]!);
    expect(pl.cells.some((cell) => cell.rawValue === "5800")).toBe(true);
    expect(pl.cells.some((cell) => (cell.displayedValue ?? cell.rawValue) === "Net Income")).toBe(true);

    // The same bytes reached OneDrive, in the named folder, and were read back.
    const stored = cloud.state.uploads.get("Elite Research/2026-02/Feb 2026 close pack.xlsx");
    expect(stored).toBeDefined();
    expect(Buffer.compare(stored.bytes, readFileSync(packPath))).toBe(0);
    expect(qb.state.lastReportQuery).toContain("start_date=2026-02-01");
  });

  test("an unbalanced trial balance stops the flow before any pack is written or archived", async () => {
    qb.state.trialBalanceOutBy = 12.5;
    const registry = createFinanceToolRegistry();
    const packPath = join(dir, "pack.xlsx");
    const run = await runFlow(reportingFlow, { start: "2026-02-01", end: "2026-02-28", packPath }, { tools: registry });
    expect(run.status).not.toBe("ok");
    expect(JSON.stringify(run)).toContain("February trial balance does not balance: debits 5800, credits 5787.5 (difference 12.5)");
    expect(existsSync(packPath)).toBe(false);
    expect(cloud.state.uploads.size).toBe(0);
  });

  test("recategorising: nothing changes until a person approves, then it applies once and reads back", async () => {
    const journalStore = new ApprovalStore();
    const registry = createFinanceToolRegistry({ journalApprovalStore: journalStore });
    const stateStore = new MemoryFlowRunStateStore();
    const approvals = new MemoryFlowApprovalStore();
    const inputs = { purchaseId: "p-1", lineId: "1", toAccountId: "61" };

    const first = await runFlow(recategorizeFlow, inputs, { tools: registry, stateStore, approvals, randomId: () => "recat" });
    expect(first.status).toBe("paused");
    expect(first.paused?.stepId).toBe("apply");
    expect(qb.state.purchaseUpdates).toBe(0);

    // The two approvals a person gives: the proposal (Journal section) and the flow step (Flows page).
    const proposals = await journalStore.list();
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("quickbooks.recategorize");
    await journalStore.approve(proposals[0]!.id, "reviewer");
    await approvals.approve(first.paused!.approvalId!, "reviewer");

    const state = await stateStore.get("run_recat");
    const done = await resumeFlow(state!, first.paused!.approvalId!, { tools: registry, stateStore, approvals });
    expect(done.error ?? null).toBeNull();
    expect(done.status).toBe("ok");
    expect(qb.state.purchaseUpdates).toBe(1);
    expect(qb.state.purchase.Line[0].AccountBasedExpenseLineDetail.AccountRef.value).toBe("61");
    expect(qb.state.purchase.Line[1].AccountBasedExpenseLineDetail.AccountRef.value).toBe("60");
    expect(qb.state.purchase.TotalAmt).toBe(150);
    expect((await journalStore.get(proposals[0]!.id))?.status).toBe("committed");
  });

  test("approving the flow step is not enough: the proposal itself must be approved", async () => {
    const journalStore = new ApprovalStore();
    const registry = createFinanceToolRegistry({ journalApprovalStore: journalStore });
    const stateStore = new MemoryFlowRunStateStore();
    const approvals = new MemoryFlowApprovalStore();
    const first = await runFlow(recategorizeFlow, { purchaseId: "p-1", lineId: "1", toAccountId: "61" }, { tools: registry, stateStore, approvals, randomId: () => "recat2" });
    await approvals.approve(first.paused!.approvalId!, "reviewer");
    const done = await resumeFlow((await stateStore.get("run_recat2"))!, first.paused!.approvalId!, { tools: registry, stateStore, approvals });
    expect(done.status).not.toBe("ok");
    expect(qb.state.purchaseUpdates).toBe(0);
  });
});
