import { test, expect, chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function waitForCdp(port: number) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* starting */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("App CDP did not start");
}

async function openApp(executable: string, env: NodeJS.ProcessEnv, port: number, log: number) {
  const child = spawn(executable, [], { env: { ...env, OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: String(port) }, stdio: ["ignore", log, log], detached: true });
  await waitForCdp(port);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page: any;
  const pageDeadline = Date.now() + 120_000;
  while (Date.now() < pageDeadline && !page) {
    page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("app-dist")) ?? browser.contexts()[0]?.pages()[0];
    if (!page) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!page) throw new Error("App page did not open");
  await page.waitForSelector("text=What do you need done", { timeout: 120_000 });
  return { child, browser, page };
}

test("connector credentials are encrypted, redacted, and survive restart", async () => {
  const appPath = process.env.YORAITO_APP_PATH?.trim();
  test.skip(!appPath, "Set YORAITO_APP_PATH to a packaged YoraitoWork app.");
  const executable = join(appPath!, "Contents", "MacOS", "YoraitoWork");
  const root = mkdtempSync(join(tmpdir(), "yoraito-connectors-e2e-"));
  const home = join(root, "home"); const userData = join(root, "userdata");
  mkdirSync(home); mkdirSync(userData);
  const env = { ...process.env, HOME: home, OPENWORK_ELECTRON_USERDATA: userData, OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1", YORAITO_TEST_SUPPRESS_DIALOGS: "1", OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1" };
  const log = openSync(join(root, "app.log"), "a");
  const connectorServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    response.writeHead(200, { "content-type": "application/json" });
    if (pathname === "/gusto/oauth/token") return response.end(JSON.stringify({ access_token: "gusto-token", expires_in: 3600 }));
    if (pathname.endsWith("/employees")) return response.end(JSON.stringify([{ id: "emp-1", first_name: "Ada" }]));
    return response.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => connectorServer.listen(0, "127.0.0.1", resolve));
  const connectorPort = (connectorServer.address() as { port: number }).port;
  let first: Awaited<ReturnType<typeof openApp>> | undefined;
  let second: Awaited<ReturnType<typeof openApp>> | undefined;
  try {
    first = await openApp(executable, env, 9364, log);
    await first.page.waitForTimeout(2500);
    await first.page.getByRole("button", { name: "Flows", exact: true }).click();
    await first.page.getByText("Connectors and credentials").click();
    const quickbooks = first.page.locator('[data-connector="quickbooks"]');
    await quickbooks.getByText("QuickBooks Online").click();
    await quickbooks.getByLabel("Realm ID").fill("realm-test");
    await quickbooks.getByLabel("Client ID").fill("client-id");
    await quickbooks.getByLabel("Client secret").fill("super-secret-value");
    await quickbooks.getByLabel("Refresh token").fill("refresh-secret-value");
    await quickbooks.getByRole("button", { name: "Save" }).click();
    await expect(first.page.getByText("quickbooks credentials saved")).toBeVisible({ timeout: 30_000 });
    await expect(quickbooks.getByText("configured")).toBeVisible();
    await expect(quickbooks.locator('input[type="password"]').first()).toHaveValue("");
    const saved = await first.page.evaluate(() => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeConnectorList"));
    expect((saved as Array<{ id: string; configured: boolean; secrets: Record<string, boolean> }>).find((item) => item.id === "quickbooks")).toMatchObject({ configured: true, secrets: { clientSecret: true, refreshToken: true } });
    await first.browser.close();
    try { process.kill(-first.child.pid!, "SIGKILL"); } catch {}
    first = undefined;

    second = await openApp(executable, env, 9365, log);
    await second.page.waitForTimeout(2500);
    const after = await second.page.evaluate(() => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeConnectorList"));
    const quickbooksAfter = (after as Array<{ id: string; configured: boolean }>).find((item) => item.id === "quickbooks");
    expect(quickbooksAfter?.configured).toBe(true);
    await second.page.getByRole("button", { name: "Flows", exact: true }).click();
    await second.page.getByText("Connectors and credentials").click();
    await expect(second.page.locator('[data-connector="quickbooks"]')).toContainText("configured");
    await expect(second.page.locator('[data-connector="quickbooks"] input[type="password"]').first()).toHaveValue("");
    await second.page.evaluate(async ({ port }) => {
      const bridge = (window as any).__OPENWORK_ELECTRON__;
      await bridge.invokeDesktop("financeConnectorSave", "gusto", {
        companyId: "company-1", clientId: "client", clientSecret: "secret", refreshToken: "refresh",
        apiBaseUrl: `http://127.0.0.1:${port}/gusto`, tokenUrl: `http://127.0.0.1:${port}/gusto/oauth/token`,
      });
      const flow = {
        schemaVersion: 1, id: "gusto-connector-e2e", name: "Gusto connector e2e", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
        inputSlots: [], steps: [{ id: "employees", op: "finance.gusto.employees", input: {} }], outputs: [{ name: "employees", from: "steps.employees" }],
      };
      await bridge.invokeDesktop("financeFlowFreeze", flow);
      return bridge.invokeDesktop("financeFlowRunStored", "gusto-connector-e2e", {});
    }, { port: connectorPort }).then((run: any) => {
      expect(run.status).toBe("ok");
      expect(run.manifest.outputs.employees[0]).toMatchObject({ id: "emp-1", first_name: "Ada" });
    });
    const health = await second.page.evaluate(() => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeConnectorHealth", "gusto"));
    expect(health).toMatchObject({ id: "gusto", ok: true });
  } finally {
    await first?.browser.close().catch(() => undefined);
    await second?.browser.close().catch(() => undefined);
    if (first?.child.pid) { try { process.kill(-first.child.pid, "SIGKILL"); } catch {} }
    if (second?.child.pid) { try { process.kill(-second.child.pid, "SIGKILL"); } catch {} }
    connectorServer.closeAllConnections(); connectorServer.close();
    if (process.env.YORAITO_KEEP_E2E_ROOT !== "1") rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
});
