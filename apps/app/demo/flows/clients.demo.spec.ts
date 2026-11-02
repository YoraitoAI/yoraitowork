import { test, expect, chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("isolates flows and connector credentials by client", async () => {
  const appPath = process.env.YORAITO_APP_PATH?.trim();
  test.skip(!appPath, "Set YORAITO_APP_PATH to a packaged YoraitoWork app.");
  const executable = join(appPath!, "Contents", "MacOS", "YoraitoWork");
  const root = mkdtempSync(join(tmpdir(), "yoraito-clients-e2e-"));
  const home = join(root, "home"); const userData = join(root, "userdata");
  mkdirSync(home); mkdirSync(userData);
  const env = { ...process.env, HOME: home, OPENWORK_ELECTRON_USERDATA: userData, OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1", YORAITO_TEST_SUPPRESS_DIALOGS: "1", OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1", OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9366" };
  const log = openSync(join(root, "app.log"), "a");
  const child = spawn(executable, [], { env, stdio: ["ignore", log, log], detached: true });
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) { try { if ((await fetch("http://127.0.0.1:9366/json/version", { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* starting */ } await new Promise((resolve) => setTimeout(resolve, 500)); }
    browser = await chromium.connectOverCDP("http://127.0.0.1:9366");
    let page: any;
    const pageDeadline = Date.now() + 120_000;
    while (Date.now() < pageDeadline && !page) { page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("app-dist")) ?? browser.contexts()[0]?.pages()[0]; if (!page) await new Promise((resolve) => setTimeout(resolve, 500)); }
    await page.waitForSelector("text=What do you need done", { timeout: 120_000 });
    const invoke = (command: string, ...args: unknown[]) => page.evaluate(({ command, args }) => (window as any).__OPENWORK_ELECTRON__.invokeDesktop(command, ...args), { command, args });
    const defaultClient = await invoke("financeClientList") as { activeId: string };
    expect(defaultClient.activeId).toBe("default");
    const flow = {
      schemaVersion: 1, id: "client-isolation", name: "Client isolation", version: 1, createdAt: "2026-11-02T00:00:00.000Z", inputSlots: [{ name: "output", label: "Output", required: false }],
      steps: [{ id: "artifact", op: "artifact.write", input: { path: "{{inputs.output}}", content: "default-only" } }],
    };
    await invoke("financeFlowFreeze", flow);
    await invoke("financeConnectorSave", "gusto", { companyId: "default-company", clientId: "id", clientSecret: "secret", refreshToken: "refresh" });
    const before = await invoke("financeFlowList") as unknown[];
    expect(before).toHaveLength(1);
    await invoke("financeClientCreate", { id: "acme", name: "Acme", baseCurrency: "EUR" });
    await invoke("financeClientSetActive", "acme");
    expect(await invoke("financeFlowList") as unknown[]).toHaveLength(0);
    const acmeConnectors = await invoke("financeConnectorList") as Array<{ id: string; configured: boolean }>;
    expect(acmeConnectors.find((connector) => connector.id === "gusto")?.configured).toBe(false);
    await page.getByRole("button", { name: "Flows", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Client" })).toHaveValue("acme");
    await page.getByRole("combobox", { name: "Client" }).selectOption("default");
    await expect(page.getByRole("combobox", { name: "Client" })).toHaveValue("default");
    expect(await invoke("financeFlowList") as unknown[]).toHaveLength(1);
    const defaultConnectors = await invoke("financeConnectorList") as Array<{ id: string; configured: boolean }>;
    expect(defaultConnectors.find((connector) => connector.id === "gusto")?.configured).toBe(true);
  } finally {
    await browser?.close().catch(() => undefined);
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch {} }
    if (process.env.YORAITO_KEEP_E2E_ROOT !== "1") rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
});
