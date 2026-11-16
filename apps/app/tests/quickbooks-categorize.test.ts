import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { resetQuickBooksSessions } from "../src/finance/connectors/quickbooks/client";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { ApprovalStore } from "../src/finance/approvals";
// @ts-expect-error — plain ESM test helper.
import { startFakeQuickBooks } from "../test-support/fake-quickbooks.mjs";

type Fake = Awaited<ReturnType<typeof startFakeQuickBooks>>;
type Proposed = { ok: boolean; errors?: string[]; proposal?: { id: string }; plan?: Record<string, unknown> };

let server: Fake;
beforeEach(async () => {
  resetQuickBooksSessions();
  server = await startFakeQuickBooks({ port: 0 });
  process.env.YORAITO_QB_CLIENT_ID = "client";
  process.env.YORAITO_QB_CLIENT_SECRET = "secret";
  process.env.YORAITO_QB_REFRESH_TOKEN = "refresh";
});
afterEach(async () => {
  await server.close();
  delete process.env.YORAITO_QB_CLIENT_ID;
  delete process.env.YORAITO_QB_CLIENT_SECRET;
  delete process.env.YORAITO_QB_REFRESH_TOKEN;
});

function setup() {
  const store = new ApprovalStore();
  const tools = createFinanceToolRegistry({ journalApprovalStore: store });
  const config = { realmId: "realm-1", apiBaseUrl: `${server.url}/v3`, oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer` };
  const propose = (changes: Array<{ lineId: string; toAccountId: string }>) =>
    tools.call("finance.quickbooks.recategorize_propose", { config, entity: "Purchase", id: "p-1", changes }) as Promise<Proposed>;
  const apply = (proposalId: string, plan: unknown) =>
    tools.call("finance.quickbooks.recategorize_apply", { config, proposalId, plan }) as Promise<{ status: string; linesChanged: number; totalAmt: number; receiptHash: string; syncToken: string }>;
  const approve = (proposalId: string) => tools.call("finance.journal.approve", { proposalId, approver: "reviewer" });
  return { tools, config, propose, apply, approve, store };
}

describe("QuickBooks chart of accounts and recategorisation", () => {
  test("reads the chart of accounts", async () => {
    const { tools, config } = setup();
    const result = (await tools.call("finance.quickbooks.accounts", { config })) as { accounts: Array<{ id: string; fullyQualifiedName: string; active: boolean }> };
    expect(result.accounts.map((account) => account.id)).toEqual(["60", "61", "62"]);
    expect(result.accounts[1]).toMatchObject({ fullyQualifiedName: "Operating:Software", active: true });
    expect(server.state.lastQuery).toContain("Active = true");
  });

  test("reports every problem as it is and opens no proposal", async () => {
    const { propose, store } = setup();
    const result = await propose([
      { lineId: "9", toAccountId: "61" },
      { lineId: "1", toAccountId: "999" },
      { lineId: "2", toAccountId: "60" },
      { lineId: "2", toAccountId: "61" },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      "Purchase p-1 has no line with id 9.",
      "Account 999 is not an active account in this QuickBooks company.",
      "Line 2 is already on account 60 (Uncategorized Expense).",
      "Line 2 is listed more than once.",
    ]);
    expect(await store.list()).toHaveLength(0);
  });

  test("an approved plan moves only the named lines, keeps amounts, and reads back", async () => {
    const { propose, approve, apply } = setup();
    const proposed = await propose([{ lineId: "1", toAccountId: "61" }]);
    expect(proposed.ok).toBe(true);
    expect(proposed.plan).toMatchObject({ syncToken: "3", totalAmt: 150, changes: [{ lineId: "1", amount: 100, fromAccountId: "60", toAccountId: "61", toAccountName: "Operating:Software" }] });
    await approve(proposed.proposal!.id);
    const receipt = await apply(proposed.proposal!.id, proposed.plan);
    expect(receipt).toMatchObject({ status: "recategorized", linesChanged: 1, totalAmt: 150, syncToken: "4" });
    expect(receipt.receiptHash).toHaveLength(64);
    expect(server.state.purchaseUpdates).toBe(1);
    const lines = server.state.lastPurchaseBody.Line;
    expect(lines[0]).toMatchObject({ Id: "1", Amount: 100, AccountBasedExpenseLineDetail: { AccountRef: { value: "61" } } });
    expect(lines[1]).toMatchObject({ Id: "2", Amount: 50, AccountBasedExpenseLineDetail: { AccountRef: { value: "60" } } });
    expect(server.state.lastPurchaseBody).toMatchObject({ Id: "p-1", SyncToken: "3" });
  });

  test("refuses to apply without an approval, and writes nothing", async () => {
    const { propose, apply } = setup();
    const proposed = await propose([{ lineId: "1", toAccountId: "61" }]);
    await expect(apply(proposed.proposal!.id, proposed.plan)).rejects.toThrow();
    expect(server.state.purchaseUpdates).toBe(0);
  });

  test("refuses a plan that is not the one that was approved", async () => {
    const { propose, approve, apply } = setup();
    const proposed = await propose([{ lineId: "1", toAccountId: "61" }]);
    await approve(proposed.proposal!.id);
    const tampered = structuredClone(proposed.plan) as { changes: Array<{ toAccountId: string }> };
    tampered.changes[0]!.toAccountId = "62";
    await expect(apply(proposed.proposal!.id, tampered)).rejects.toThrow();
    expect(server.state.purchaseUpdates).toBe(0);
  });

  test("refuses when the transaction changed after it was proposed", async () => {
    const { propose, approve, apply } = setup();
    const proposed = await propose([{ lineId: "1", toAccountId: "61" }]);
    await approve(proposed.proposal!.id);
    server.state.purchase.SyncToken = "9";
    await expect(apply(proposed.proposal!.id, proposed.plan)).rejects.toThrow("changed in QuickBooks after it was proposed (version 3, now 9)");
    expect(server.state.purchaseUpdates).toBe(0);
  });

  test("a read-back that does not match is an error and the approval stays uncommitted", async () => {
    const { propose, approve, apply, store } = setup();
    const proposed = await propose([{ lineId: "1", toAccountId: "61" }]);
    await approve(proposed.proposal!.id);
    server.state.ignoreUpdate = true;
    await expect(apply(proposed.proposal!.id, proposed.plan)).rejects.toThrow("line 1 is on account 60, approved 61");
    expect((await store.get(proposed.proposal!.id))?.status).toBe("approved");
  });
});
