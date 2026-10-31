import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";

import { createFinanceMcpServer } from "../src/finance/mcp/server";

const dirs: string[] = [];
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.YORAITO_RECIPE_DIR;
});

async function connect() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createFinanceMcpServer();
  const client = new Client({ name: "recipe-persistence", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  clients.push(client);
  return client;
}

const recipe = {
  schemaVersion: 1 as const,
  id: "persisted-concentration",
  name: "Persisted concentration",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
  inputSlots: [],
  steps: [{ id: "c", tool: "finance.analysis.concentration", input: { entities: [{ name: "A", value: 80 }, { name: "B", value: 20 }] } }],
};

describe("finance MCP recipe persistence", () => {
  test("saves, lists, gets, and runs a recipe after a server restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-mcp-recipes-"));
    dirs.push(dir);
    process.env.YORAITO_RECIPE_DIR = dir;

    const first = await connect();
    await first.callTool({ name: "finance_recipe_save", arguments: { recipe } });
    const listed = await first.callTool({ name: "finance_recipe_list", arguments: {} });
    const listText = listed.content[0];
    expect(listText && listText.type === "text" ? listText.text : "").toContain("persisted-concentration");
    await first.close();

    const second = await connect();
    const got = await second.callTool({ name: "finance_recipe_get", arguments: { id: "persisted-concentration" } });
    const gotText = got.content[0];
    expect(gotText && gotText.type === "text" ? gotText.text : "").toContain("Persisted concentration");
    const run = await second.callTool({
      name: "finance_recipe_run_stored",
      arguments: { id: "persisted-concentration", inputs: {} },
    });
    const runText = run.content[0];
    expect(runText && runText.type === "text" ? runText.text : "").toContain("\"hhi\":6800");
  });
});
