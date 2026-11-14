import { describe, expect, test } from "bun:test";

import { financeTools } from "../src/finance/tools";

describe("finance tool registry", () => {
  test("lists operations, analysis, flows, and trust boundaries", () => {
    const names = financeTools.list().map((tool) => tool.name).sort();
    expect(names).toEqual([
      "artifact.write",
      "browser.actions",
      "browser.run",
      "check.equals",
      "check.trial_balance",
      "computer.program",
      "data.contract",
      "data.ingest",
      "data.inspect",
      "data.parquet",
      "data.records",
      "data.snapshot",
      "data.snapshots",
      "decision.apply",
      "decision.get",
      "decision.list",
      "decision.record",
      "decision.save",
      "document.extract",
      "finance.analysis.concentration",
      "finance.analysis.quality_of_earnings",
      "finance.analysis.ratios",
      "finance.analysis.synergy",
      "finance.analysis.trend",
      "finance.analysis.valuation",
      "finance.analysis.working_capital",
      "finance.avalara.calculate_tax",
      "finance.bank.accounts",
      "finance.bank.transactions",
      "finance.connector.health",
      "finance.drive.read",
      "finance.drive.search",
      "finance.drive.upload",
      "finance.email.attachment",
      "finance.email.read",
      "finance.email.search",
      "finance.flow.approvals",
      "finance.flow.approve",
      "finance.flow.capture",
      "finance.flow.capture_session",
      "finance.flow.draft",
      "finance.flow.drafts",
      "finance.flow.evidence",
      "finance.flow.evidence_export",
      "finance.flow.freeze",
      "finance.flow.get",
      "finance.flow.list",
      "finance.flow.local_draft",
      "finance.flow.repair",
      "finance.flow.resume",
      "finance.flow.run",
      "finance.flow.run_get",
      "finance.flow.run_state",
      "finance.flow.run_stored",
      "finance.flow.runs",
      "finance.flow.verify",
      "finance.gusto.employees",
      "finance.gusto.payroll",
      "finance.gusto.payrolls",
      "finance.journal.approve",
      "finance.journal.commit",
      "finance.journal.list",
      "finance.journal.propose",
      "finance.journal.propose_as_user",
      "finance.journal.verify_approval",
      "finance.operation.run",
      "finance.quickbooks.accounts",
      "finance.quickbooks.balance_sheet",
      "finance.quickbooks.cash_flow",
      "finance.quickbooks.company",
      "finance.quickbooks.expenses",
      "finance.quickbooks.invoices",
      "finance.quickbooks.journal_post",
      "finance.quickbooks.journal_void",
      "finance.quickbooks.profit_loss",
      "finance.quickbooks.recategorize_apply",
      "finance.quickbooks.recategorize_propose",
      "finance.quickbooks.transactions",
      "finance.quickbooks.trial_balance",
      "human.step",
      "query.duckdb",
      "query.sql",
      "report.pack",
      "report.statements",
      "shell.run",
      "table.dedupe",
      "table.filter",
      "table.group",
      "table.join",
      "table.map",
      "table.read",
      "table.to_rows",
      "workbook.template",
      "workbook.write",
    ]);
    expect(financeTools.list()).toHaveLength(94);
    expect(financeTools.mcpTools()).toHaveLength(59);
    expect(financeTools.mcpTools()[0]?.inputSchema).toBeTypeOf("object");
    expect(financeTools.get("table.read")?.exposure).toBe("internal");
    expect(financeTools.get("finance.flow.run")?.exposure).toBe("flow");
  });

  test("keeps analysis available as a model-facing calculation surface", async () => {
    const result = await financeTools.call("finance.analysis.working_capital", {
      revenue: 1_000_000,
      cogs: 600_000,
      accounts_receivable: 120_000,
      inventory: 80_000,
      accounts_payable: 70_000,
    }) as { cash_conversion_cycle: number };
    expect(result.cash_conversion_cycle).toBe(50);
  });

  test("rejects an unknown operation", async () => {
    await expect(financeTools.call("finance.not_a_tool", {})).rejects.toThrow("Unknown finance tool");
  });
});
