import { test, expect, chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("full app smoke: shell, chat surface, local flow draft, freeze, run, evidence", async () => {
  const appPath = process.env.YORAITO_APP_PATH?.trim();
  test.skip(!appPath, "Set YORAITO_APP_PATH to a packaged YoraitoWork app.");
  const executable = join(appPath!, "Contents", "MacOS", "YoraitoWork");
  const root = mkdtempSync(join(tmpdir(), "yoraito-full-app-e2e-"));
  const home = join(root, "home"); const userData = join(root, "userdata");
  mkdirSync(home); mkdirSync(userData);
  const flow = {
    schemaVersion: 1, id: "full-app-flow", name: "Full app flow", version: 1, createdAt: "2026-11-02T00:00:00.000Z", inputSlots: [],
    steps: [{ id: "artifact", op: "artifact.write", input: { path: join(root, "full-app-output.txt"), content: "ok" } }],
    outputs: [{ name: "artifact", from: "steps.artifact" }],
  };
  const modelServer = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ model: "fake", choices: [{ message: { content: JSON.stringify(flow) } }] }));
  });
  await new Promise<void>((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
  const modelPort = (modelServer.address() as { port: number }).port;
  const env = { ...process.env, HOME: home, OPENWORK_ELECTRON_USERDATA: userData, OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1", YORAITO_TEST_SUPPRESS_DIALOGS: "1", OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1", OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9367" };
  const log = openSync(join(root, "app.log"), "a");
  const child = spawn(executable, [], { env, stdio: ["ignore", log, log], detached: true });
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) { try { if ((await fetch("http://127.0.0.1:9367/json/version", { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* starting */ } await new Promise((resolve) => setTimeout(resolve, 500)); }
    browser = await chromium.connectOverCDP("http://127.0.0.1:9367");
    let page: any;
    const pageDeadline = Date.now() + 120_000;
    while (Date.now() < pageDeadline && !page) { page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("app-dist")) ?? browser.contexts()[0]?.pages()[0]; if (!page) await new Promise((resolve) => setTimeout(resolve, 500)); }
    await page.waitForSelector("text=What do you need done", { timeout: 120_000 });
    await expect(page.getByRole("button", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Library" })).toBeVisible();
    await expect(page.locator('[contenteditable="true"]').first()).toBeVisible();
    const captured = await page.evaluate(async () => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeFlowCapture", {
      sessionId: "capture-e2e",
      id: "captured-e2e",
      name: "Captured e2e",
      messages: [{
        id: "msg_capture",
        parts: [{
          id: "part_capture", messageID: "msg_capture", type: "tool",
          tool: "yoraito-finance_finance_operation_run", callID: "call_capture",
          state: { status: "completed", input: { op: "table.read", input: { content: "a,b\n1,2", headerRow: 0 } }, output: { headers: ["a", "b"], rows: [] } },
        }],
      }],
    }));
    expect(captured.errors).toEqual([]);
    expect(captured.flow.id).toBe("captured-e2e");
    expect(captured.flow.steps[0].op).toBe("table.read");
    await page.getByRole("button", { name: "Flows", exact: true }).click();
    await page.getByPlaceholder("Read the orders file, map the columns, deduplicate order IDs, and write a revenue workbook").fill("Write a small artifact");
    await page.getByLabel("Local model URL").fill(`http://127.0.0.1:${modelPort}/v1`);
    await page.getByLabel("Local model name").fill("fake");
    await page.getByRole("button", { name: "Draft locally" }).click();
    await expect(page.locator("[data-flow-draft] textarea")).toHaveValue(/full-app-flow/, { timeout: 30_000 });
    await page.getByText("Draft, review, or freeze a flow").click();
    await page.getByRole("button", { name: "Freeze", exact: true }).click();
    await expect(page.getByText(/Frozen full-app-flow/)).toBeVisible({ timeout: 30_000 });
    const card = page.locator('[data-flow-id="full-app-flow"]');
    await card.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("Full app flow completed.")).toBeVisible({ timeout: 60_000 });
    await page.locator("[data-flow-run]").first().click();
    await expect(page.getByText("Artifacts")).toBeVisible();

  } finally {
    await browser?.close().catch(() => undefined);
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
    modelServer.closeAllConnections(); modelServer.close();
    if (process.env.YORAITO_KEEP_E2E_ROOT !== "1") rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
});
