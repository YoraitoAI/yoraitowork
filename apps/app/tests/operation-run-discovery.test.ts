import { describe, expect, test } from "bun:test";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { EXPLORATION_OPERATIONS } from "../src/finance/tools/operation-run-tools";

describe("finance.operation.run discovery", () => {
  const registry = createFinanceToolRegistry({});
  const tool = registry.list().find((descriptor) => descriptor.name === "finance.operation.run");

  test("the description names every allowed operation, so a model need not guess", () => {
    expect(tool).toBeDefined();
    for (const name of EXPLORATION_OPERATIONS) expect(tool?.description).toContain(name);
  });

  test("every listed operation exists in the registry", () => {
    for (const name of EXPLORATION_OPERATIONS) expect(registry.get(name)).toBeDefined();
  });

  test("an invented name is rejected and the error lists the valid ones", async () => {
    await expect(registry.call("finance.operation.run", { op: "loadWorkbook", input: {} }))
      .rejects.toThrow(/not permitted.*Use exactly one of: table\.read/s);
  });

  test("unsafe operations stay blocked", async () => {
    for (const op of ["journal.propose", "shell.run", "browser.replay"]) {
      await expect(registry.call("finance.operation.run", { op, input: {} })).rejects.toThrow("not permitted");
    }
  });
});
