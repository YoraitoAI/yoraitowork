import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { QuickBooksError, createQuickBooksClient, resetQuickBooksSessions } from "../src/finance/connectors/quickbooks/client";
import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeQuickBooks } from "../test-support/fake-quickbooks.mjs";

const servers: { close: () => Promise<void> }[] = [];
beforeEach(() => resetQuickBooksSessions());
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fake() {
  const server = await startFakeQuickBooks({ port: 0 });
  servers.push(server);
  return server;
}

function config(server: { url: string }) {
  return {
    clientId: "client",
    clientSecret: "secret",
    refreshToken: "refresh",
    realmId: "realm-1",
    apiBaseUrl: `${server.url}/v3`,
    oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer`,
  };
}

describe("QuickBooks read connector", () => {
  test("reads company, invoices, expenses, and reports", async () => {
    const server = await fake();
    const client = createQuickBooksClient(config(server));
    const company = (await client.getCompany()) as { CompanyInfo: { CompanyName: string } };
    expect(company.CompanyInfo.CompanyName).toBe("Acme Demo");
    const invoices = (await client.listInvoices({ limit: 10 })) as { QueryResponse: { Invoice: unknown[] } };
    expect(invoices.QueryResponse.Invoice).toHaveLength(1);
    const expenses = (await client.listExpenses({ since: "2026-09-01" })) as { QueryResponse: { Purchase: unknown[] } };
    expect(expenses.QueryResponse.Purchase).toHaveLength(1);
    expect(await client.getBalanceSheet({ asOf: "2026-09-30" })).toHaveProperty("Header");
    expect(await client.getProfitLoss({ start: "2026-09-01", end: "2026-09-30" })).toHaveProperty("Header");
  });

  test("reads the trial balance and cash flow, passing the basis when one is named", async () => {
    const server = await fake();
    const client = createQuickBooksClient(config(server));
    expect(await client.getTrialBalance({ start: "2026-02-01", end: "2026-02-28", accountingMethod: "Accrual" })).toHaveProperty("Header.ReportName", "TrialBalance");
    expect(server.state.lastReportQuery).toContain("accounting_method=Accrual");
    expect(server.state.lastReportQuery).toContain("start_date=2026-02-01");
    expect(await client.getCashFlow({ start: "2026-02-01", end: "2026-02-28" })).toHaveProperty("Header.ReportName", "CashFlow");
    expect(server.state.lastReportQuery).not.toContain("accounting_method");
  });

  test("searches transactions by entity and date range", async () => {
    const server = await fake();
    const client = createQuickBooksClient(config(server));
    const result = await client.searchTransactions({ entity: "Purchase", start: "2026-09-01", end: "2026-09-30" }) as { QueryResponse: { Purchase: unknown[] } };
    expect(result.QueryResponse.Purchase).toHaveLength(1);
  });

  test("uses Intuit's documented token endpoint by default", async () => {
    const calls: string[] = [];
    const fakeFetch = async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).includes("/oauth2/v1/tokens/bearer")) {
        return Response.json({ access_token: "token", expires_in: 3600 });
      }
      return Response.json({ ok: true });
    };
    const client = createQuickBooksClient(
      { clientId: "client", clientSecret: "secret", refreshToken: "refresh", realmId: "realm-1" },
      fakeFetch as typeof fetch,
    );
    await client.getCompany();
    expect(calls[0]).toContain("/oauth2/v1/tokens/bearer");
  });

  test("refreshes once and sends auth plus request id", async () => {
    const server = await fake();
    const client = createQuickBooksClient(config(server));
    await client.getCompany();
    await client.listInvoices();
    expect(server.state.tokenRequests).toBe(1);
    expect(server.state.lastAuthorization).toBe("Bearer fake-access-token");
    expect(server.state.lastRequestId.length).toBeGreaterThan(0);
  });

  test("returns a typed auth error", async () => {
    const server = await fake();
    server.state.failToken = true;
    const client = createQuickBooksClient(config(server));
    await expect(client.getCompany()).rejects.toMatchObject({ code: "auth", status: 401 });
  });

  test("returns a typed rate-limit error", async () => {
    const server = await fake();
    server.state.failApi = 429;
    const client = createQuickBooksClient(config(server));
    await expect(client.getCompany()).rejects.toBeInstanceOf(QuickBooksError);
    await expect(client.getCompany()).rejects.toMatchObject({ code: "rate_limited" });
  });

  test("journal post requires approval, reads back, and voids with a receipt", async () => {
    const server = await fake();
    process.env.YORAITO_QB_CLIENT_ID = "client";
    process.env.YORAITO_QB_CLIENT_SECRET = "secret";
    process.env.YORAITO_QB_REFRESH_TOKEN = "refresh";
    try {
      const journal = {
        entity: "Example Preparer",
        period: "2026-09",
        date: "2026-09-30",
        currency: "INR",
        memo: "QBO journal write test",
        lines: [
          { account: "1100", debit: 25_000, credit: 0 },
          { account: "6100", debit: 0, credit: 25_000 },
        ],
      };
      const proposed = (await financeTools.call("finance.journal.propose", { journal, proposedBy: "preparer" })) as {
        ok: boolean;
        proposal: { id: string };
        journal: typeof journal & { totals: unknown };
      };
      expect(proposed.ok).toBe(true);
      await financeTools.call("finance.journal.approve", { proposalId: proposed.proposal.id, approver: "reviewer" });
      const config = { realmId: "realm-1", apiBaseUrl: `${server.url}/v3`, oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer` };
      const receipt = (await financeTools.call("finance.quickbooks.journal_post", {
        config,
        proposalId: proposed.proposal.id,
        journal: proposed.journal,
      })) as { status: string; quickbooksId: string; totalAmt: number; readBackTotal: number; receiptHash: string };
      expect(receipt).toMatchObject({ status: "posted", quickbooksId: "je-1", totalAmt: 25_000, readBackTotal: 25_000 });
      expect(receipt.receiptHash).toHaveLength(64);
      expect(server.state.journalRequests).toBe(1);
      expect(server.state.lastJournalBody.Line).toHaveLength(2);
      expect(server.state.lastJournalBody.Line[0]).toMatchObject({ Amount: 25_000, JournalEntryLineDetail: { PostingType: "Debit", AccountRef: { value: "1100" } } });

      const voided = (await financeTools.call("finance.quickbooks.journal_void", {
        config,
        id: "je-1",
        syncToken: "1",
      })) as { status: string; receiptHash: string };
      expect(voided.status).toBe("voided");
      expect(voided.receiptHash).toHaveLength(64);
      expect(server.state.lastVoidBody).toEqual({ Id: "je-1", SyncToken: "1" });
    } finally {
      delete process.env.YORAITO_QB_CLIENT_ID;
      delete process.env.YORAITO_QB_CLIENT_SECRET;
      delete process.env.YORAITO_QB_REFRESH_TOKEN;
    }
  });

  test("fails closed when credentials are absent from the environment", async () => {
    const server = await fake();
    await expect(
      financeTools.call("finance.quickbooks.company", {
        config: { realmId: "realm-1", apiBaseUrl: `${server.url}/v3`, oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer` },
      }),
    ).rejects.toMatchObject({ code: "auth" });
  });

  test("is wired into financeTools without exposing credentials", async () => {
    const server = await fake();
    process.env.YORAITO_QB_CLIENT_ID = "client";
    process.env.YORAITO_QB_CLIENT_SECRET = "secret";
    process.env.YORAITO_QB_REFRESH_TOKEN = "refresh";
    try {
      const result = (await financeTools.call("finance.quickbooks.company", {
        config: { realmId: "realm-1", apiBaseUrl: `${server.url}/v3`, oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer` },
      })) as { data: { CompanyInfo: { CompanyName: string } } };
      expect(result.data.CompanyInfo.CompanyName).toBe("Acme Demo");
    } finally {
      delete process.env.YORAITO_QB_CLIENT_ID;
      delete process.env.YORAITO_QB_CLIENT_SECRET;
      delete process.env.YORAITO_QB_REFRESH_TOKEN;
    }
    const names = financeTools.list().map((tool) => tool.name);
    expect(names).toContain("finance.quickbooks.invoices");
    expect(names).toContain("finance.quickbooks.profit_loss");
  });
});
