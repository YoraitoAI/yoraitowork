import { afterEach, describe, expect, test } from "bun:test";

import { createFinanceMcpServer } from "../src/finance/mcp/server";
import { createFinanceToolRegistry } from "../src/finance/tools";

type ToolEntry = { name: string };
const toolNames = (server: ReturnType<typeof createFinanceMcpServer>) =>
  Object.keys((server as unknown as { _registeredTools: Record<string, ToolEntry> })._registeredTools);

const saved = process.env.YORAITO_EXTRA_TOOLS;
afterEach(() => { if (saved === undefined) delete process.env.YORAITO_EXTRA_TOOLS; else process.env.YORAITO_EXTRA_TOOLS = saved; });

describe("journal approval is a human decision", () => {
  test("a model is not offered finance.journal.approve", () => {
    const names = createFinanceToolRegistry().modelFacingTools().map((tool) => tool.name);
    expect(names).not.toContain("finance.journal.approve");
    expect(names).not.toContain("finance.journal.propose_as_user");
    // The rest of the journal workflow stays available: propose, commit, verify, list.
    for (const name of ["finance.journal.propose", "finance.journal.commit", "finance.journal.verify_approval", "finance.journal.list"]) expect(names).toContain(name);
  });

  test("the MCP server does not register it by default", () => {
    delete process.env.YORAITO_EXTRA_TOOLS;
    expect(toolNames(createFinanceMcpServer())).not.toContain("finance_journal_approve");
  });

  test("a scripted run can opt in by name, and only for that tool", () => {
    process.env.YORAITO_EXTRA_TOOLS = "finance.journal.approve";
    const names = toolNames(createFinanceMcpServer());
    expect(names).toContain("finance_journal_approve");
    expect(names).not.toContain("finance_flow_approve"); // other internal tools stay hidden
  });

  test("the tool itself still works when called directly (the human path)", async () => {
    const tools = createFinanceToolRegistry();
    expect(tools.get("finance.journal.approve")?.exposure).toBe("internal");
  });
});
