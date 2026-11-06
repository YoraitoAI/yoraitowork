import { test, expect, chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("packaged workbench: run, approve, resume, and inspect evidence", async () => {
  const appPath = process.env.YORAITO_APP_PATH?.trim();
  test.skip(!appPath, "Set YORAITO_APP_PATH to a packaged YoraitoWork app.");
  const executable = join(appPath!, "Contents", "MacOS", "YoraitoWork");
  const sidecar = join(appPath!, "Contents", "Resources", "finance-mcp", "server.mjs");
  const root = mkdtempSync(join(tmpdir(), "yoraito-workbench-e2e-"));
  const home = join(root, "home");
  const userData = join(root, "userdata");
  mkdirSync(home, { recursive: true });
  mkdirSync(userData, { recursive: true });

  const env = {
    ...process.env,
    HOME: home,
    OPENWORK_ELECTRON_USERDATA: userData,
    YORAITO_FLOW_DIR: join(userData, "finance", "flows"),
    YORAITO_RUN_DIR: join(userData, "finance", "runs"),
    YORAITO_RUN_STATE_DIR: join(userData, "finance", "run-states"),
    YORAITO_APPROVAL_DIR: join(userData, "finance", "approvals"),
    YORAITO_JOURNAL_APPROVAL_DIR: join(userData, "finance", "journal-approvals"),
    YORAITO_DRAFT_DIR: join(userData, "finance", "drafts"),
    YORAITO_DECISION_DIR: join(userData, "finance", "decisions"),
    YORAITO_LEDGER_PATH: join(userData, "finance", "ledger.jsonl"),
    // This spec plays the human reviewer; journal approval is not offered to a model.
    YORAITO_EXTRA_TOOLS: "finance.journal.approve",
    YORAITO_REPLAY_DIR: join(userData, "finance", "replay"),
  };

  const transport = new StdioClientTransport({ command: process.execPath, args: [sidecar], env });
  const mcp = new Client({ name: "workbench-e2e-seed", version: "1" });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await mcp.callTool({ name, arguments: args });
    const text = result.content?.find((entry) => entry.type === "text")?.text ?? "null";
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };

  let child: ReturnType<typeof spawn> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    await mcp.connect(transport);
    const journal = {
      entity: "E2E", period: "2026-09", date: "2026-09-30", currency: "USD", memo: "Workbench e2e",
      lines: [{ account: "1100", debit: 100, credit: 0 }, { account: "6100", debit: 0, credit: 100 }],
    };
    const proposal = await call("finance_journal_propose", { journal, proposedBy: "agent" });
    await call("finance_journal_approve", { proposalId: proposal.proposal.id, approver: "reviewer" });
    const flow = {
      schemaVersion: 1, id: "workbench-e2e", name: "Workbench E2E", version: 1, createdAt: "2026-10-31T00:00:00.000Z", inputSlots: [],
      steps: [{ id: "commit", op: "finance.journal.commit", approval: { action: "journal.commit", summary: "Commit the workbench journal" }, input: { proposalId: proposal.proposal.id, journal: proposal.journal } }],
    };
    await call("finance_flow_freeze", { flow });
    const run = await call("finance_flow_run_stored", { id: "workbench-e2e", inputs: {} });
    expect(run.status).toBe("paused");
    await mcp.close();

    const logFd = openSync(join(root, "app.log"), "a");
    child = spawn(executable, [], { env: { ...env, OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1", YORAITO_TEST_SUPPRESS_DIALOGS: "1", OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1", OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9361" }, stdio: ["ignore", logFd, logFd], detached: true });
    child.on("error", () => undefined);
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch("http://127.0.0.1:9361/json/version", { signal: AbortSignal.timeout(1000) });
        if (response.ok) break;
      } catch { /* app still starting */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    browser = await chromium.connectOverCDP("http://127.0.0.1:9361", { timeout: 120_000 });
    let page: any;
    const pageDeadline = Date.now() + 120_000;
    while (Date.now() < pageDeadline && !page) {
      page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("app-dist")) ?? browser.contexts()[0]?.pages()[0];
      if (!page) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(page).toBeTruthy();
    await page!.waitForSelector("text=What do you need done", { timeout: 120_000 });
    await page!.getByRole("button", { name: "Flows", exact: true }).click();
    await expect(page!.getByText("Waiting for approval")).toBeVisible({ timeout: 60_000 });
    await page!.getByRole("button", { name: /Approve/ }).click();
    await expect(page!.getByText("Approved, ready to resume")).toBeVisible({ timeout: 60_000 });
    const signed = await page!.evaluate(() => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeFlowApprovals"));
    expect((signed as Array<{ status: string; decisionSignature?: string; approvedRole?: string }>).find((approval) => approval.status === "approved")).toMatchObject({ approvedRole: "reviewer" });
    expect((signed as Array<{ decisionSignature?: string }>).find((approval) => approval.decisionSignature)?.decisionSignature).toHaveLength(64);
    await page!.getByRole("button", { name: /Resume/ }).click();
    await expect(page!.getByText(/completed\./)).toBeVisible({ timeout: 60_000 });
    await expect(page!.getByText("Exceptions")).toBeVisible();
    await page!.locator("[data-flow-run]").first().click();
    await expect(page!.getByText("Artifacts")).toBeVisible();
  } finally {
    await browser?.close().catch(() => undefined);
    if (child?.pid) { try { process.kill(-child.pid, "SIGTERM"); } catch {} }
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (child?.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
    if (process.env.YORAITO_KEEP_E2E_ROOT !== "1") rmSync(root, { recursive: true, force: true });
  }
});
