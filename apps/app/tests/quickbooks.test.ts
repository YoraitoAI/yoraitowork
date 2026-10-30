import { afterEach, describe, expect, test } from "bun:test";

import { QuickBooksError, createQuickBooksClient } from "../src/finance/connectors/quickbooks/client";
import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeQuickBooks } from "../test-support/fake-quickbooks.mjs";

const servers: { close: () => Promise<void> }[] = [];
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
