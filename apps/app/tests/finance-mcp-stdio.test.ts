import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

describe("finance MCP stdio process", () => {
  test.skipIf(!process.env.ELECTRON_BIN || !existsSync(resolve(import.meta.dir, "../dist-finance-mcp/server.mjs")))(
    "runs the packaged bundle under Electron-as-Node",
    async () => {
      const transport = new StdioClientTransport({
        command: process.env.ELECTRON_BIN!,
        args: [resolve(import.meta.dir, "../dist-finance-mcp/server.mjs")],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stderr: "pipe",
      });
      const client = new Client({ name: "yoraito-electron-test", version: "1.0.0" });
      clients.push(client);
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(59);
    },
    20_000,
  );

  test("starts as a real child process and lists tools", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(import.meta.dir, "../src/finance/mcp/server.ts")],
      stderr: "pipe",
    });
    const client = new Client({ name: "yoraito-stdio-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(59);
    expect(tools.map((tool) => tool.name)).toContain("finance_analysis_ratios");
  }, 20_000);
});
