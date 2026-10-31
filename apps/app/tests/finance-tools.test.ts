import { afterEach, describe, expect, test } from "bun:test";

import { createBankRecScenario, scenarioToDelimited } from "../src/finance/bank-rec/scenario";
import { createCalcScenario } from "../src/finance/calc/scenario";
import { financeTools } from "../src/finance/tools";
// @ts-expect-error — plain ESM test helper.
import { startFakeLocalModel } from "../test-support/fake-local-model.mjs";

const servers: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe("finance tool registry", () => {
  test("lists modular tools and exposes MCP input schemas", () => {
    const names = financeTools.list().map((tool) => tool.name).sort();
    expect(names).toEqual([
      "artifact.write",
      "check.equals",
      "document.extract",
      "finance.analysis.concentration",
      "finance.analysis.quality_of_earnings",
      "finance.analysis.ratios",
      "finance.analysis.synergy",
      "finance.analysis.trend",
      "finance.analysis.valuation",
      "finance.analysis.working_capital",
      "finance.bank_rec.match",
      "finance.calculation.receipt",
      "finance.drive.read",
      "finance.drive.search",
      "finance.email.attachment",
      "finance.email.read",
      "finance.email.search",
      "finance.flow.approvals",
      "finance.flow.approve",
      "finance.flow.freeze",
      "finance.flow.get",
      "finance.flow.list",
      "finance.flow.resume",
      "finance.flow.run",
      "finance.flow.run_get",
      "finance.flow.run_state",
      "finance.flow.run_stored",
      "finance.flow.runs",
      "finance.journal.approve",
      "finance.journal.commit",
      "finance.journal.list",
      "finance.journal.propose",
      "finance.local_model.chat",
      "finance.local_model.probe",
      "finance.quickbooks.balance_sheet",
      "finance.quickbooks.company",
      "finance.quickbooks.expenses",
      "finance.quickbooks.invoices",
      "finance.quickbooks.journal_post",
      "finance.quickbooks.journal_void",
      "finance.quickbooks.profit_loss",
      "finance.recipe.freeze",
      "finance.recipe.get",
      "finance.recipe.list",
      "finance.recipe.run",
      "finance.recipe.run_stored",
      "finance.recipe.save",
      "finance.statement.parse",
      "query.sql",
      "table.dedupe",
      "table.filter",
      "table.group",
      "table.join",
      "table.map",
      "table.read",
      "table.to_rows",
      "workbook.write",
    ]);
    const mcp = financeTools.mcpTools();
    expect(mcp).toHaveLength(34);
    expect(mcp[0]?.inputSchema).toBeTypeOf("object");
    expect(financeTools.get("finance.bank_rec.match")?.sideEffect).toBe("read");
  });

  test("parses a statement through the tool", async () => {
    const scenario = createBankRecScenario("clean");
    const content = scenarioToDelimited(scenario, "bank");
    const parsed = (await financeTools.call("finance.statement.parse", {
      kind: "bank",
      format: "csv",
      content,
      settings: scenario.settings,
    })) as { rows: { amount: number }[]; warnings: string[] };
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows[0]?.amount).toBe(125000);
    expect(parsed.warnings).toHaveLength(0);
  });

  test("matches bank to ledger through the tool", async () => {
    const scenario = createBankRecScenario("clean");
    const parsedBank = (await financeTools.call("finance.statement.parse", {
      kind: "bank",
      format: "table",
      headers: scenario.bank.headers,
      rows: scenario.bank.rows,
      settings: scenario.settings,
    })) as { rows: unknown[] };
    const parsedLedger = (await financeTools.call("finance.statement.parse", {
      kind: "ledger",
      format: "table",
      headers: scenario.ledger.headers,
      rows: scenario.ledger.rows,
      settings: scenario.settings,
    })) as { rows: unknown[] };
    const run = (await financeTools.call("finance.bank_rec.match", {
      bank: parsedBank.rows,
      ledger: parsedLedger.rows,
      settings: scenario.settings,
      createdAt: scenario.createdAt,
    })) as { matches: unknown[]; exceptions: unknown[]; stats: { matched: number } };
    expect(run.matches).toHaveLength(8);
    expect(run.exceptions).toHaveLength(0);
    expect(run.stats.matched).toBe(8);
  });

  test("builds a calculation receipt through the tool", async () => {
    const scenario = createCalcScenario("stale");
    const receipt = (await financeTools.call("finance.calculation.receipt", {
      workbook: scenario.workbook,
      sheet: scenario.sheet,
      cell: scenario.target,
      createdAt: scenario.createdAt,
    })) as { status: string; difference: number; hash: string };
    expect(receipt.status).toBe("mismatch");
    expect(receipt.difference).toBe(40500);
    expect(receipt.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("rejects invalid input", async () => {
    await expect(financeTools.call("finance.bank_rec.match", {})).rejects.toThrow();
    await expect(financeTools.call("finance.not_a_tool", {})).rejects.toThrow("Unknown finance tool");
  });

  test("probes and chats with a local model through tools", async () => {
    const server = await startFakeLocalModel({ port: 0, behavior: "ok" });
    servers.push(server);
    const config = { baseUrl: server.url, model: "yoraito-essential-v1" };
    const probe = (await financeTools.call("finance.local_model.probe", { config })) as {
      ok: boolean;
      model: string;
    };
    expect(probe.ok).toBe(true);
    expect(probe.model).toBe("yoraito-essential-v1");

    const reply = (await financeTools.call("finance.local_model.chat", {
      config,
      messages: [{ role: "user", content: "Explain a mismatch." }],
    })) as { content: string; model: string };
    expect(reply.content).toContain("1,200,000.00");
  });
});
