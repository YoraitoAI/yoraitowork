import type { FlowDefinition } from "../src/finance/flows/schema";

export const scenarioOrders = [
  "Example Co",
  "February 2026",
  "",
  "Order ID,Paid At,Payment Method,Subtotal,Delivery Status",
  "1,2026-02-01,card,100,delivered",
  "2,2026-02-02,transfer,200,undelivered",
  "2,2026-02-02,transfer,200,undelivered",
].join("\n");

export const scenarioPayroll = [
  "employee,gross,tax,net",
  "A,1000,200,800",
  "B,2000,400,1600",
].join("\n");

const base = { schemaVersion: 1 as const, version: 1, createdAt: "2026-10-31T00:00:00.000Z" };

export function revenueFlowScenario(id = "scenario-revenue"): FlowDefinition {
  return {
    ...base,
    id,
    name: "Revenue working scenario",
    inputSlots: [
      { name: "orders", label: "Orders", required: true },
      { name: "outputPath", label: "Workbook", required: true },
    ],
    steps: [
      { id: "read", op: "table.read", input: { content: "{{inputs.orders}}", headerRow: 3 } },
      { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { "Order ID": "order_id", "Paid At": "paid_at", "Payment Method": "method", Subtotal: "subtotal", "Delivery Status": "status" } } },
      { id: "deduped", op: "table.dedupe", needs: ["mapped"], input: { table: "{{steps.mapped}}", key: "order_id" } },
      { id: "grouped", op: "table.group", needs: ["deduped"], input: { table: "{{steps.deduped.table}}", by: ["method"], aggregates: [{ column: "subtotal", op: "sum", as: "revenue" }] } },
      { id: "total", op: "table.group", needs: ["grouped"], input: { table: "{{steps.grouped}}", by: [], aggregates: [{ column: "revenue", op: "sum", as: "revenue" }] } },
      { id: "check", op: "check.equals", needs: ["total"], input: { label: "revenue total", actual: "{{steps.total.rows.0.revenue}}", expected: 300 } },
      { id: "sheet", op: "table.to_rows", needs: ["grouped"], input: { table: "{{steps.grouped}}" } },
      { id: "workbook", op: "workbook.write", needs: ["sheet"], input: { path: "{{inputs.outputPath}}", sheets: [{ name: "Revenue", header: true, rows: "{{steps.sheet.rows}}" }] } },
    ],
    outputs: [{ name: "workbook", from: "steps.workbook" }],
  };
}

export function payrollFlowScenario(id = "scenario-payroll"): FlowDefinition {
  return {
    ...base,
    id,
    name: "Payroll variance scenario",
    inputSlots: [
      { name: "payroll", label: "Payroll", required: true },
      { name: "outputPath", label: "Workbook", required: true },
    ],
    steps: [
      { id: "read", op: "table.read", input: { content: "{{inputs.payroll}}" } },
      { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { employee: "employee", gross: "gross", tax: "tax", net: "net" } } },
      { id: "total", op: "table.group", needs: ["mapped"], input: { table: "{{steps.mapped}}", by: [], aggregates: [{ column: "net", op: "sum", as: "net" }] } },
      { id: "check", op: "check.equals", needs: ["total"], input: { label: "net pay", actual: "{{steps.total.rows.0.net}}", expected: 2400 } },
      { id: "sheet", op: "table.to_rows", needs: ["mapped"], input: { table: "{{steps.mapped}}" } },
      { id: "workbook", op: "workbook.write", needs: ["sheet"], input: { path: "{{inputs.outputPath}}", sheets: [{ name: "Payroll", header: true, rows: "{{steps.sheet.rows}}" }] } },
    ],
  };
}

export function journalApprovalFlowScenario(id = "scenario-journal-approval"): FlowDefinition {
  return {
    ...base,
    id,
    name: "Journal approval scenario",
    inputSlots: [],
    steps: [
      { id: "propose", op: "finance.journal.propose", input: { proposedBy: "agent", journal: { entity: "E2E", period: "2026-09", date: "2026-09-30", currency: "USD", memo: "Approval rail", lines: [{ account: "1100", debit: 100, credit: 0 }, { account: "6100", debit: 0, credit: 100 }] } } },
      { id: "commit", op: "finance.journal.commit", needs: ["propose"], approval: { action: "journal.commit", summary: "Commit the approved journal" }, input: { proposalId: "{{steps.propose.proposal.id}}", journal: "{{steps.propose.journal}}" } },
    ],
  };
}

export function flowScenarioInputs(root: string) {
  return {
    revenue: { orders: scenarioOrders, outputPath: `${root}/revenue.xlsx` },
    payroll: { payroll: scenarioPayroll, outputPath: `${root}/payroll.xlsx` },
    approval: {},
  };
}
