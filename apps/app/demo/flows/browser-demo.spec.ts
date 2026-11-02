import { test, expect, chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Cdp = { send: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<Record<string, any>>; close: () => void };

async function connectCdp(endpoint: string): Promise<Cdp> {
  const socket = new WebSocket(endpoint);
  await new Promise<void>((resolve, reject) => { socket.addEventListener("open", () => resolve(), { once: true }); socket.addEventListener("error", () => reject(new Error("CDP failed")), { once: true }); });
  let nextId = 0;
  const pending = new Map<number, { resolve: (value: Record<string, any>) => void; reject: (error: Error) => void }>();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, any>; error?: { message?: string } };
    if (!message.id) return;
    const item = pending.get(message.id); if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result ?? {});
  });
  return {
    send(method, params = {}, sessionId) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    close() { socket.close(); },
  };
}

async function attachFixture(endpoint: string, url: string) {
  const version = await fetch(`${endpoint}/json/version`).then((response) => response.json()) as { webSocketDebuggerUrl: string };
  const cdp = await connectCdp(version.webSocketDebuggerUrl);
  let targetId = "";
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const targets = await fetch(`${endpoint}/json/list`).then((response) => response.json()) as Array<{ type: string; url: string; id: string }>;
    const target = targets.find((candidate) => candidate.type === "page" && candidate.url.startsWith(url));
    if (target) { targetId = target.id; break; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!targetId) throw new Error("Fixture target not found");
  const attached = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const sessionId = String(attached.sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  return {
    cdp, sessionId,
    async evaluate<T>(expression: string) {
      const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw new Error(`Page evaluation failed: ${JSON.stringify(result.exceptionDetails)}`);
      return (result.result as { value: T }).value;
    },
    async click(selector: string) {
      let point: { x: number; y: number } | undefined;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try { point = await this.evaluate<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); if (point) break; } catch { /* context may be settling */ }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!point) throw new Error(`Fixture selector not found: ${selector}`);
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 }, sessionId);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 }, sessionId);
    },
    close() { cdp.close(); },
  };
}

test("records a browser task, creates a flow, and replays it with evidence", async () => {
  const appPath = process.env.YORAITO_APP_PATH?.trim();
  test.skip(!appPath, "Set YORAITO_APP_PATH to a packaged YoraitoWork app.");
  const executable = join(appPath!, "Contents", "MacOS", "YoraitoWork");
  const root = mkdtempSync(join(tmpdir(), "yoraito-browser-demo-e2e-"));
  const home = join(root, "home"); const userData = join(root, "userdata");
  mkdirSync(home); mkdirSync(userData);
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><html><head><title>Browser demo fixture</title></head><body><h1>Example record</h1><label>Name<input aria-label="Name"></label><button onclick="document.querySelector('h1').textContent='Hello '+document.querySelector('input').value">Greet</button></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}/`;
  const env = {
    ...process.env, HOME: home, OPENWORK_ELECTRON_USERDATA: userData,
    YORAITO_FLOW_DIR: join(userData, "finance", "flows"), YORAITO_RUN_DIR: join(userData, "finance", "runs"),
    YORAITO_RUN_STATE_DIR: join(userData, "finance", "run-states"), YORAITO_APPROVAL_DIR: join(userData, "finance", "approvals"),
    YORAITO_LEDGER_PATH: join(userData, "finance", "ledger.jsonl"), YORAITO_REPLAY_DIR: join(userData, "finance", "replay"),
    OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1", YORAITO_TEST_SUPPRESS_DIALOGS: "1",
    OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1", OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: "9363",
  };
  const logFd = openSync(join(root, "app.log"), "a");
  const child = spawn(executable, [], { env, stdio: ["ignore", logFd, logFd], detached: true });
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  let fixture: Awaited<ReturnType<typeof attachFixture>> | undefined;
  try {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      try { if ((await fetch("http://127.0.0.1:9363/json/version", { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* starting */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    browser = await chromium.connectOverCDP("http://127.0.0.1:9363");
    let page: any;
    const pageDeadline = Date.now() + 120_000;
    while (Date.now() < pageDeadline && !page) {
      page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().includes("app-dist")) ?? browser.contexts()[0]?.pages()[0];
      if (!page) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await page?.waitForSelector("text=What do you need done", { timeout: 120_000 });
    await page.evaluate((target) => (window as any).__OPENWORK_ELECTRON__.browser.createTab(target, "browser-demo-e2e"), url);
    fixture = await attachFixture("http://127.0.0.1:9363", url);
    await page.waitForTimeout(3000);
    const rulesReady = await page.evaluate(async () => {
      const bridge = (window as any).__OPENWORK_ELECTRON__.browser;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (await bridge.setAgentPermissionRules([])) return true;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      return false;
    });
    expect(rulesReady).toBe(true);
    await page.getByRole("button", { name: "Flows", exact: true }).click();
    await page.getByText("Record or convert a browser task").click();
    await page.getByRole("button", { name: "Find browser tabs" }).click();
    await page.getByRole("button", { name: new RegExp(`Start in http://127.0.0.1:${port}`) }).click();
    await expect(page.locator('[data-browser-demo-phase="recording"]')).toBeVisible({ timeout: 30_000 });
    await fixture.click('input[aria-label="Name"]');
    await fixture.cdp.send("Input.insertText", { text: "Ada" }, fixture.sessionId);
    await fixture.click("button");
    await page.getByRole("button", { name: "Select information" }).click();
    await fixture.click("h1");
    await page.getByRole("button", { name: "Finish recording" }).click();
    await expect(page.locator('[data-browser-demo-phase="draft"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-browser-demo-phase="draft"]')).toContainText("fill");
    await page.getByRole("button", { name: "Create flow draft" }).click();
    await page.getByText("Draft, review, or freeze a flow").click();
    await expect(page.locator("[data-flow-draft] textarea")).toHaveValue(/browser\.run/, { timeout: 10_000 });
    await page.getByRole("button", { name: "Freeze", exact: true }).click();
    await expect(page.getByText(/Frozen browser-browser-workflow/)).toBeVisible({ timeout: 30_000 });
    const flowCard = page.locator('[data-flow-id="browser-browser-workflow"]');
    await flowCard.getByLabel("Starting page").fill(url);
    await flowCard.getByLabel("Parameters JSON").fill('{"input_2":"Ada"}');
    await flowCard.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("Browser workflow completed.")).toBeVisible({ timeout: 120_000 });
    const runs = await page.evaluate(() => (window as any).__OPENWORK_ELECTRON__.invokeDesktop("financeFlowRuns"));
    const browserRun = (runs as Array<{ flowId: string }>).find((run) => run.flowId === "browser-browser-workflow") as any;
    expect(browserRun).toBeTruthy();
    expect(browserRun.steps[0].output.fields.field_4).toBe("Hello Ada");
    expect(browserRun.steps[0].output.screenshots).toHaveLength(4);
    expect((browserRun.steps[0].output.screenshots as string[]).every((file) => existsSync(file))).toBe(true);
  } finally {
    fixture?.close();
    await browser?.close().catch(() => undefined);
    try { process.kill(-child.pid!, "SIGKILL"); } catch { /* already gone */ }
    server.closeAllConnections(); server.close();
    if (process.env.YORAITO_KEEP_E2E_ROOT !== "1") rmSync(root, { recursive: true, force: true }); else console.log("E2E root", root);
  }
});
