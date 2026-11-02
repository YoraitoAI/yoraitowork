import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { draftFlowWithLocalModel } from "../src/finance/flows/local-author";
import { createFinanceToolRegistry } from "../src/finance/tools";

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); });

async function fakeModel(content: string) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ model: "fake", choices: [{ message: { content } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push({ close: () => new Promise((resolve) => server.close(() => resolve())) });
  return { baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, model: "fake" };
}

describe("local flow authoring", () => {
  test("parses and validates a compact model-authored flow", async () => {
    const model = await fakeModel(JSON.stringify({
      schemaVersion: 1, id: "local-flow", name: "Local flow", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
      inputSlots: [{ name: "orders", label: "Orders", required: true }],
      steps: [{ id: "read", op: "table.read", input: { content: "{{inputs.orders}}", headerRow: 0 } }],
      outputs: [{ name: "rows", from: "steps.read" }],
    }));
    const result = await draftFlowWithLocalModel({ description: "Read orders", inputs: ["orders"], config: model, tools: createFinanceToolRegistry() });
    expect(result.flow.id).toBe("local-flow");
    expect(result.flow.steps[0]?.op).toBe("table.read");
  });

  test("rejects an invalid flow", async () => {
    const model = await fakeModel(JSON.stringify({ schemaVersion: 1, id: "bad", name: "Bad", version: 1, createdAt: "2026-11-02T00:00:00.000Z", inputSlots: [], steps: [{ id: "x", op: "unknown.op", input: {} }] }));
    await expect(draftFlowWithLocalModel({ description: "Bad", config: model, tools: createFinanceToolRegistry() })).rejects.toThrow("failed validation");
  });
});
