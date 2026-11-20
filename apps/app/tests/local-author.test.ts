import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { draftFlowWithLocalModel } from "../src/finance/flows/local-author";
import { isAuthorableOperation, operationCatalog } from "../src/finance/flows/author-catalog";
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

describe("the authoring prompt is built from the registry", () => {
  const registry = createFinanceToolRegistry();
  const catalog = operationCatalog(registry.list());
  const eligible = registry.list().filter(isAuthorableOperation);

  test("every eligible operation is listed with its real input fields, and only those", () => {
    for (const tool of eligible) expect(catalog).toContain(`- ${tool.name} {`);
    expect(catalog.split("\n")).toHaveLength(eligible.length);
    const table = catalog.split("\n").find((line) => line.startsWith("- table.read "))!;
    // Fields come from the schema: an optional field is marked, a required one is not.
    expect(table).toMatch(/headerRow\?:/);
  });

  test("wider-reach tools are not offered", () => {
    for (const name of ["finance.", "shell.run", "browser.run", "computer.program", "connector.tally.write"]) expect(catalog).not.toContain(`- ${name}`);
  });

  test("a new operation shows up and a removed one disappears without touching the prompt", () => {
    const tools = [
      { name: "demo.sum", sideEffect: "read" as const, description: "Add numbers. More detail.", inputSchema: { properties: { values: { type: "array", items: { type: "number" } }, unit: { enum: ["a", "b"] } }, required: ["values"] }, outputSchema: { properties: { total: { type: "number" } } } },
      { name: "demo.old", sideEffect: "read" as const, description: "DEPRECATED: use demo.sum.", inputSchema: {}, outputSchema: {} },
      { name: "demo.write", sideEffect: "write" as const, description: "Writes elsewhere.", inputSchema: {}, outputSchema: {} },
    ];
    expect(operationCatalog(tools)).toBe('- demo.sum {values: [number], unit?: "a"|"b"} -> {total}: Add numbers.');
  });

  test("the whole prompt stays inside the local model's size limit", () => {
    expect(catalog.length).toBeLessThan(12_000);
  });
});
