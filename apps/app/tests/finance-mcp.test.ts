import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, test } from "bun:test";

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
  test("lists the model-facing finance tools", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(42);
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("finance_analysis_working_capital");
    expect(names).toContain("finance_quickbooks_profit_loss");
    expect(names).toContain("finance_flow_run");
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

  test("runs a flow through the model-facing MCP surface", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "finance_flow_run",
      arguments: {
        flow: {
          schemaVersion: 1,
          id: "mcp-smoke",
          name: "MCP smoke",
          version: 1,
          createdAt: "2026-10-31T00:00:00.000Z",
          inputSlots: [{ name: "content", label: "CSV", required: true }],
          steps: [{ id: "read", op: "table.read", input: { content: "{{inputs.content}}" } }],
        },
        inputs: { content: "order_id,amount\n1,100" },
      },
    });
    const text = result.content[0];
    const run = JSON.parse(text && text.type === "text" ? text.text : "{}") as { status: string; manifest: { steps: unknown[] } };
    expect(run.status).toBe("ok");
    expect(run.manifest.steps).toHaveLength(1);
  });

  test("returns a tool error without killing the server", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "finance_analysis_working_capital",
      arguments: { revenue: 1 },
    });
    expect(result.isError).toBe(true);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(42);
  });
});
