import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sidecar = resolve(appRoot, "dist-finance-mcp/server.mjs");
if (!existsSync(sidecar)) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Build the finance sidecar first." }, null, 2));
  process.exit(0);
}

const root = mkdtempSync(join(tmpdir(), "yoraito-flows-e2e-"));
const env = {
  ...process.env,
  YORAITO_FLOW_DIR: join(root, "flows"),
  YORAITO_RUN_DIR: join(root, "runs"),
  YORAITO_RUN_STATE_DIR: join(root, "states"),
  YORAITO_APPROVAL_DIR: join(root, "approvals"),
  YORAITO_JOURNAL_APPROVAL_DIR: join(root, "journal-approvals"),
  YORAITO_LEDGER_PATH: join(root, "ledger.jsonl"),
  // The scripted run plays the human reviewer; journal approval is not offered to a model.
  YORAITO_EXTRA_TOOLS: "finance.journal.approve",
};
let transport;
let client;
let connected = false;

const connect = async () => {
  transport = new StdioClientTransport({ command: process.execPath, args: [sidecar], env });
  client = new Client({ name: "flows-e2e", version: "1.0.0" });
  await client.connect(transport);
  connected = true;
};

const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content?.find((entry) => entry.type === "text")?.text ?? "null";
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
};
const orders = [
  "Acme Research",
  "February 2026",
  "",
  "Order ID,Paid At,Payment Method,Subtotal,Delivery Status",
  "1,2026-02-01,quantum,100,delivered",
  "2,2026-02-02,bitcoin,200,undelivered",
  "2,2026-02-02,bitcoin,200,undelivered",
].join("\n");
const payroll = [
  "employee,gross,tax,net",
  "A,1000,200,800",
  "B,2000,400,1600",
].join("\n");

const revenueFlow = {
  schemaVersion: 1,
  id: "e2e-revenue",
  name: "E2E revenue",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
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
const payrollFlow = {
  schemaVersion: 1,
  id: "e2e-payroll",
  name: "E2E payroll",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
  inputSlots: [{ name: "payroll", label: "Payroll", required: true }, { name: "outputPath", label: "Workbook", required: true }],
  steps: [
    { id: "read", op: "table.read", input: { content: "{{inputs.payroll}}" } },
    { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { employee: "employee", gross: "gross", tax: "tax", net: "net" } } },
    { id: "total", op: "table.group", needs: ["mapped"], input: { table: "{{steps.mapped}}", by: [], aggregates: [{ column: "net", op: "sum", as: "net" }] } },
    { id: "check", op: "check.equals", needs: ["total"], input: { label: "net pay", actual: "{{steps.total.rows.0.net}}", expected: 2400 } },
    { id: "sheet", op: "table.to_rows", needs: ["mapped"], input: { table: "{{steps.mapped}}" } },
    { id: "workbook", op: "workbook.write", needs: ["sheet"], input: { path: "{{inputs.outputPath}}", sheets: [{ name: "Payroll", header: true, rows: "{{steps.sheet.rows}}" }] } },
  ],
};
const journalFlow = {
  schemaVersion: 1,
  id: "e2e-journal-approval",
  name: "E2E journal approval",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
  inputSlots: [],
  steps: [
    { id: "propose", op: "finance.journal.propose", input: { proposedBy: "agent", journal: { entity: "E2E", period: "2026-09", date: "2026-09-30", currency: "USD", memo: "Approval rail", lines: [{ account: "1100", debit: 100, credit: 0 }, { account: "6100", debit: 0, credit: 100 }] } } },
    { id: "commit", op: "finance.journal.commit", needs: ["propose"], approval: { action: "journal.commit", summary: "Commit the approved journal" }, input: { proposalId: "{{steps.propose.proposal.id}}", journal: "{{steps.propose.journal}}" } },
  ],
};

try {
  await connect();
  await call("finance_flow_freeze", { flow: revenueFlow });
  await call("finance_flow_freeze", { flow: payrollFlow });
  await call("finance_flow_freeze", { flow: journalFlow });

  const revenue = await call("finance_flow_run_stored", { id: "e2e-revenue", inputs: { orders, outputPath: join(root, "revenue.xlsx") } });
  if (revenue.status !== "ok") throw new Error(`Revenue flow: ${JSON.stringify(revenue)}`);
  const payrollRun = await call("finance_flow_run_stored", { id: "e2e-payroll", inputs: { payroll, outputPath: join(root, "payroll.xlsx") } });
  if (payrollRun.status !== "ok") throw new Error(`Payroll flow: ${JSON.stringify(payrollRun)}`);

  const paused = await call("finance_flow_run_stored", { id: "e2e-journal-approval", inputs: {} });
  if (paused.status !== "paused" || !paused.paused?.runId || !paused.paused?.approvalId) throw new Error(`Approval flow did not pause: ${JSON.stringify(paused)}`);
  const state = await call("finance_flow_run_state", { runId: paused.paused.runId });
  const journalProposal = state.steps.propose.proposal.id;
  await call("finance_journal_approve", { proposalId: journalProposal, approver: "reviewer" });
  await client.close();
  connected = false;
  const approvalPath = join(env.YORAITO_APPROVAL_DIR, `${paused.paused.approvalId}.json`);
  const approval = JSON.parse(readFileSync(approvalPath, "utf8"));
  const at = new Date().toISOString();
  const stable = (value) => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]))
    : value;
  const decisionHash = createHash("sha256").update(JSON.stringify(stable({ approval: approval.payloadHash, approver: "reviewer", at, decision: "approved" }))).digest("hex");
  writeFileSync(approvalPath, JSON.stringify({ ...approval, status: "approved", approvedBy: "reviewer", approvedAt: at, decisionHash }, null, 2));
  await connect();
  const resumed = await call("finance_flow_resume", { runId: paused.paused.runId, approvalId: paused.paused.approvalId });
  if (resumed.status !== "ok") throw new Error(`Resume failed: ${JSON.stringify(resumed)}`);

  const runs = await call("finance_flow_runs", {});
  const ledger = readFileSync(env.YORAITO_LEDGER_PATH, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  console.log(JSON.stringify({
    ok: true,
    revenue: { steps: revenue.manifest.steps.length, runHash: revenue.manifest.runHash },
    payroll: { steps: payrollRun.manifest.steps.length, runHash: payrollRun.manifest.runHash },
    approval: { runId: paused.paused.runId, journalProposal, resumed: resumed.status },
    runs: runs.length,
    ledgerEvents: ledger.length,
    ledgerTypes: [...new Set(ledger.map((event) => event.type))],
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exitCode = 1;
} finally {
  if (connected) await client.close().catch(() => undefined);
  rmSync(root, { recursive: true, force: true });
}
