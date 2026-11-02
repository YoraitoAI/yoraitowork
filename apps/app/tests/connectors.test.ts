import { afterEach, describe, expect, test } from "bun:test";
import { connectorEnv, connectorStatus, validateConnectorConfig } from "../src/finance/connectors/credentials";
import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeConnectors } from "../test-support/fake-connectors.mjs";

const servers: Array<{ close: () => Promise<void> }> = [];
const keys = ["YORAITO_GUSTO_CLIENT_ID", "YORAITO_GUSTO_CLIENT_SECRET", "YORAITO_GUSTO_REFRESH_TOKEN", "YORAITO_GUSTO_COMPANY_ID", "YORAITO_GUSTO_API_BASE_URL", "YORAITO_GUSTO_TOKEN_URL", "YORAITO_PLAID_CLIENT_ID", "YORAITO_PLAID_SECRET", "YORAITO_PLAID_ACCESS_TOKEN", "YORAITO_PLAID_ENVIRONMENT", "YORAITO_PLAID_API_BASE_URL", "YORAITO_AVALARA_ACCOUNT_ID", "YORAITO_AVALARA_LICENSE_KEY", "YORAITO_AVALARA_COMPANY_CODE", "YORAITO_AVALARA_ENVIRONMENT", "YORAITO_AVALARA_API_BASE_URL"];
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});

async function fake() {
  const server = await startFakeConnectors({ port: 0 });
  servers.push(server);
  process.env.YORAITO_GUSTO_CLIENT_ID = "gid";
  process.env.YORAITO_GUSTO_CLIENT_SECRET = "gsecret";
  process.env.YORAITO_GUSTO_REFRESH_TOKEN = "grefresh";
  process.env.YORAITO_GUSTO_COMPANY_ID = "c1";
  process.env.YORAITO_GUSTO_TOKEN_URL = `${server.url}/gusto/oauth/token`;
  process.env.YORAITO_GUSTO_API_BASE_URL = `${server.url}/gusto`;
  process.env.YORAITO_PLAID_CLIENT_ID = "pid";
  process.env.YORAITO_PLAID_SECRET = "psecret";
  process.env.YORAITO_PLAID_ACCESS_TOKEN = "paccess";
  process.env.YORAITO_PLAID_ENVIRONMENT = "sandbox";
  process.env.YORAITO_PLAID_API_BASE_URL = `${server.url}/plaid`;
  process.env.YORAITO_AVALARA_ACCOUNT_ID = "aid";
  process.env.YORAITO_AVALARA_LICENSE_KEY = "license";
  process.env.YORAITO_AVALARA_COMPANY_CODE = "DEFAULT";
  process.env.YORAITO_AVALARA_ENVIRONMENT = "sandbox";
  process.env.YORAITO_AVALARA_API_BASE_URL = `${server.url}/avalara`;
  return server;
}

describe("connector credentials", () => {
  test("validates, redacts secrets, and maps stored values to environment variables", () => {
    const config = validateConnectorConfig("quickbooks", { realmId: "r1", clientId: "id", clientSecret: "secret", refreshToken: "refresh", sandbox: true });
    const store = { quickbooks: config };
    const status = connectorStatus(store)[0]!;
    expect(status.configured).toBe(true);
    expect(status.values.realmId).toBe("r1");
    expect(status.secrets.clientSecret).toBe(true);
    expect(status.values.clientSecret).toBeUndefined();
    expect(status.values.refreshToken).toBeUndefined();
    expect(connectorEnv(store)).toMatchObject({ YORAITO_QUICKBOOKS_CLIENT_ID: "id", YORAITO_QUICKBOOKS_CLIENT_SECRET: "secret", YORAITO_QUICKBOOKS_SANDBOX: "true" });
    expect(() => validateConnectorConfig("gusto", { companyId: "c" })).toThrow("Client ID");
  });
});

describe("payroll, bank, and tax connectors", () => {
  test("reads Gusto employees and payroll detail", async () => {
    const server = await fake();
    const employees = await financeTools.call("finance.gusto.employees", {}) as Array<{ id: string }>;
    expect(employees[0]?.id).toBe("e1");
    const payrolls = await financeTools.call("finance.gusto.payrolls", { start: "2026-09-01", end: "2026-09-30" }) as Array<{ payroll_id: string }>;
    expect(payrolls[0]?.payroll_id).toBe("p1");
    const detail = await financeTools.call("finance.gusto.payroll", { id: "p1" }) as { totals: { gross: number } };
    expect(detail.totals.gross).toBe(10000);
    expect(server.state.gustoTokenRequests).toBeGreaterThan(0);
    expect(server.state.gustoAuth).toBe("Bearer gusto-token");
  });

  test("reads bank accounts and transactions", async () => {
    const server = await fake();
    const accounts = await financeTools.call("finance.bank.accounts", {}) as { accounts: Array<{ account_id: string }> };
    expect(accounts.accounts[0]?.account_id).toBe("acc1");
    const transactions = await financeTools.call("finance.bank.transactions", { start: "2026-09-01", end: "2026-09-30" }) as { transactions: Array<{ transaction_id: string }> };
    expect(transactions.transactions[0]?.transaction_id).toBe("t1");
    expect(server.state.plaidBodies[0]?.body).toMatchObject({ client_id: "pid", secret: "psecret", access_token: "paccess" });
  });

  test("calculates tax without committing the invoice", async () => {
    const server = await fake();
    const result = await financeTools.call("finance.avalara.calculate_tax", {
      date: "2026-09-30", customerCode: "C1", address: { line1: "1 Main", city: "Austin", region: "TX", postalCode: "78701", country: "US" },
      lines: [{ number: "1", amount: 100, description: "Services" }],
    }) as { totalTax: number };
    expect(result.totalTax).toBe(8);
    expect(server.state.avalaraBody.commit).toBe(false);
    expect(server.state.avalaraAuth).toBe(`Basic ${btoa("aid:license")}`);
  });

  test("checks connector health without writing", async () => {
    await fake();
    const health = await financeTools.call("finance.connector.health", { id: "gusto" }) as { ok: boolean; latencyMs: number };
    expect(health.ok).toBe(true);
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    const bank = await financeTools.call("finance.connector.health", { id: "plaid" }) as { ok: boolean };
    expect(bank.ok).toBe(true);
    const tax = await financeTools.call("finance.connector.health", { id: "avalara" }) as { ok: boolean };
    expect(tax.ok).toBe(true);
  });

  test("fails closed when a connector is not configured", async () => {
    await expect(financeTools.call("finance.bank.transactions", { start: "2026-09-01", end: "2026-09-30" })).rejects.toMatchObject({ code: "auth" });
  });
});
