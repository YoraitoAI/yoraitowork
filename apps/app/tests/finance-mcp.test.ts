import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createFinanceMcpServer } from "../src/finance/mcp/server";

const close: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(close.splice(0).map((fn) => fn()));
});

async function connect() {
  const server = createFinanceMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "yoraito-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  close.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

describe("finance MCP server", () => {
  test("lists the same 34 finance tools", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(34);
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("finance_analysis_working_capital");
    expect(names).toContain("finance_quickbooks_profit_loss");
    expect(names).toContain("finance_statement_parse");
    expect(names.every((name) => /^[A-Za-z0-9_-]+$/.test(name))).toBe(true);
    expect(tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);
  });

  test("calls an analysis tool and returns JSON", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "finance_analysis_working_capital",
      arguments: {
        revenue: 1_000_000,
        cogs: 600_000,
        accounts_receivable: 120_000,
        inventory: 80_000,
        accounts_payable: 70_000,
      },
    });
    const text = result.content[0];
    expect(text && text.type === "text" ? text.text : "").toContain("cash_conversion_cycle");
  });

  test("runs the bank reconciliation journey on the fixture files over MCP", async () => {
    const client = await connect();
    const fixture = (name: string) => readFileSync(resolve(import.meta.dir, "../test-fixtures/bank-rec", name), "utf8");
    const parse = async (kind: "bank" | "ledger", name: string) => {
      const result = await client.callTool({
        name: "finance_statement_parse",
        arguments: { kind, format: "csv", content: fixture(name) },
      });
      const text = result.content[0];
      return JSON.parse(text && text.type === "text" ? text.text : "{}") as { rows: unknown[] };
    };

    const bank = await parse("bank", "bank-hdfc-sep-2026.csv");
    const ledger = await parse("ledger", "gl-qbo-sep-2026.csv");
    const matched = await client.callTool({
      name: "finance_bank_rec_match",
      arguments: { bank: bank.rows, ledger: ledger.rows },
    });
    const text = matched.content[0];
    const run = JSON.parse(text && text.type === "text" ? text.text : "{}") as {
      stats: { bankCount: number; ledgerCount: number; matched: number; exceptionCount: number };
      hash: string;
    };
    expect(run.stats).toMatchObject({ bankCount: 26, ledgerCount: 25, matched: 21, exceptionCount: 6 });
    expect(run.hash).toHaveLength(64);
  });

  test("returns a tool error without killing the server", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "finance_analysis_working_capital",
      arguments: { revenue: 1 },
    });
    expect(result.isError).toBe(true);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(34);
  });
});
