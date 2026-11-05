import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const targetSchema = z.object({ role: z.string().optional(), name: z.string().optional(), tag: z.string().optional() });
const stepSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(["navigate", "click", "fill", "select", "key", "extract"]),
  target: targetSchema.optional(),
  parameter: z.string().optional(),
  field: z.string().optional(),
  key: z.enum(["Enter", "Tab", "Escape"]).optional(),
});

type CdpMessage = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message?: string }; sessionId?: string };

async function appBrowserEndpoint() {
  const port = Number.parseInt(process.env.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT ?? "", 10);
  if (!Number.isFinite(port) || port <= 0) return null;
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
  if (!response?.ok) return null;
  const version = await response.json() as { webSocketDebuggerUrl?: string };
  return version.webSocketDebuggerUrl ?? null;
}

const COMMON_ENV_KEYS = ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "USER", "LOGNAME", "SHELL"];
// Windows names these differently and Chrome needs several of them to start
// (SystemRoot for networking and crypto, the profile folders for its data).
const WINDOWS_ENV_KEYS = [
  "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS",
];

/** The few environment variables the replay browser may see. Windows env names are case-insensitive ("Path"), so match that way there. */
export function chromeEnvironment(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const windows = platform === "win32";
  const allowed = new Set((windows ? [...COMMON_ENV_KEYS, ...WINDOWS_ENV_KEYS] : COMMON_ENV_KEYS).map((key) => windows ? key.toUpperCase() : key));
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && allowed.has(windows ? entry[0].toUpperCase() : entry[0])),
  );
}

/** Browsers to try, in order. YORAITO_BROWSER_PATH overrides the search. */
export function browserCandidates(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (env.YORAITO_BROWSER_PATH) return [env.YORAITO_BROWSER_PATH];
  if (platform === "darwin") {
    return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES ?? "C:\\Program Files", env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    return [
      ...roots.map((root) => `${root}\\Google\\Chrome\\Application\\chrome.exe`),
      // Edge ships with every supported Windows and is Chromium, so replay works without installing Chrome.
      ...roots.slice(0, 2).map((root) => `${root}\\Microsoft\\Edge\\Application\\msedge.exe`),
    ];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

async function chromeEndpoint(value?: string): Promise<{ endpoint: string; stop: () => void }> {
  const configured = value?.trim() || process.env.YORAITO_BROWSER_ENDPOINT?.trim();
  if (configured) {
    if (configured.startsWith("ws://") || configured.startsWith("wss://")) return { endpoint: configured, stop: () => undefined };
    const response = await fetch(`${configured.replace(/\/$/, "")}/json/version`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error("The configured browser is not available for replay.");
    const version = await response.json() as { webSocketDebuggerUrl?: string };
    if (!version.webSocketDebuggerUrl) throw new Error("The configured browser did not expose a replay endpoint.");
    return { endpoint: version.webSocketDebuggerUrl, stop: () => undefined };
  }
  const { existsSync, mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawn } = await import("node:child_process");
  const candidates = browserCandidates();
  const executable = candidates.find((candidate) => existsSync(candidate));
  if (!executable) throw new Error("Browser replay needs Google Chrome, Chromium or Edge. Install one or set YORAITO_BROWSER_PATH.");
  const profile = mkdtempSync(join(tmpdir(), "yoraito-replay-"));
  const chromeEnv = chromeEnvironment();
  const child = spawn(executable, ["--headless", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessChecks", "about:blank"], { stdio: ["ignore", "ignore", "pipe"], env: chromeEnv });
  // Chrome keeps profile files locked until it exits, so delete after exit, retrying briefly.
  const cleanup = () => { try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ } };
  child.once("exit", cleanup);
  try {
  const endpoint = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Browser replay did not start.")); }, 15_000);
    child.once("error", (error) => { clearTimeout(timer); reject(new Error(`Browser replay could not start: ${error.message}`)); });
    let output = "";
    child.stderr?.on("data", (chunk) => {
      output += String(chunk);
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(output);
      if (match?.[1]) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once("exit", () => { clearTimeout(timer); reject(new Error("Browser replay exited before it started.")); });
  });
  return { endpoint, stop: () => { child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 2000).unref?.(); } };
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

async function cdp(endpoint: string) {
  const socket = new WebSocket(endpoint);
  let nextId = 0;
  const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  const listeners = new Set<(message: CdpMessage) => void>();
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error("Browser replay connection timed out.")); }, 5000);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Browser replay connection failed.")); }, { once: true });
  });
  socket.addEventListener("message", (event) => {
    let message: CdpMessage;
    try { message = JSON.parse(String(event.data)) as CdpMessage; } catch { return; }
    if (message.id) {
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message || "Browser command failed."));
      else item.resolve(message.result ?? {});
      return;
    }
    for (const listener of listeners) listener(message);
  });
  return {
    async send(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
      await ready;
      const id = ++nextId;
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 15_000);
        pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(new Error(`${method}: ${error.message}`)); } });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(listener: (message: CdpMessage) => void) { listeners.add(listener); return () => listeners.delete(listener); },
    async event(method: string, sessionId: string, timeout = 5000) {
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { off(); reject(new Error(`Browser event timed out: ${method}`)); }, timeout);
        const off = this.on((message) => {
          if (message.method === method && message.sessionId === sessionId) { clearTimeout(timer); off(); resolve(); }
        });
      });
    },
    close() { socket.close(); },
  };
}

function domFunction(source: string) {
  return `(() => {
    const normalize = (value) => String(value ?? "").replace(/\\s+/g, " ").trim().toLowerCase();
    const label = (element) => normalize([
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.id ? document.querySelector('label[for="' + CSS.escape(element.id) + '"]')?.textContent : "",
      [...(element.labels || [])].map((item) => item.textContent).join(" "),
      element.textContent,
      "value" in element ? element.value : "",
    ].filter(Boolean).join(" "));
    const roleOf = (element) => (element.getAttribute("role") || ({ a: "link", button: "button", input: element.type === "checkbox" ? "checkbox" : element.type === "radio" ? "radio" : "textbox", textarea: "textbox", select: "combobox", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading" }[element.tagName.toLowerCase()] || "text")).toLowerCase();
    const find = (target) => {
      const role = target?.role ? String(target.role).toLowerCase() : "";
      const name = target?.name ? normalize(target.name) : "";
      const tag = target?.tag ? String(target.tag).toLowerCase() : "";
      const candidates = [...document.querySelectorAll('a,button,input,textarea,select,[role],h1,h2,h3,h4,h5,h6')].filter((element) => {
        if (!(element instanceof HTMLElement) || element.offsetParent === null && getComputedStyle(element).position !== "fixed") return false;
        if (tag && element.tagName.toLowerCase() !== tag) return false;
        if (role && role !== "text" && roleOf(element) !== role) return false;
        if (name && !label(element).includes(name)) return false;
        return true;
      });
      if (candidates.length !== 1) return { element: null, count: candidates.length, candidates: candidates.slice(0, 8).map((element) => ({ role: roleOf(element), tag: element.tagName.toLowerCase(), name: [...(element.labels || [])].map((item) => item.textContent).join(" ").trim() || element.getAttribute("aria-label") || element.textContent?.replace(/\\s+/g, " ").trim().slice(0, 80) || "" })) };
      return { element: candidates[0], count: 1 };
    };
    ${source}
  })()`;
}

const findExpression = (target: unknown) => domFunction(`
    const target = ${JSON.stringify(target)};
    const found = find(target);
    if (!found.element) return { ok: false, count: found.count, candidates: found.candidates };
    globalThis.__yoraitoReplayElement = found.element;
    return { ok: true, tag: found.element.tagName.toLowerCase(), role: roleOf(found.element), name: label(found.element).slice(0, 160) };
`);

type ReplayDriver = {
  connection: Awaited<ReturnType<typeof cdp>>;
  sessionId: string;
  close: () => Promise<void>;
};

async function waitForTarget(connection: Awaited<ReturnType<typeof cdp>>, startUrl: string) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const targets = await connection.send("Target.getTargets");
    const infos = (targets.targetInfos ?? []) as Array<{ type?: string; url?: string; targetId?: string }>;
    const target = infos.find((info) => info.type === "page" && info.url?.startsWith(startUrl));
    if (target?.targetId) return target.targetId;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The browser did not open the recorded page.");
}

async function openReplayTab(startUrl: string, endpoint?: string): Promise<ReplayDriver> {
  const appEndpoint = endpoint ? null : await appBrowserEndpoint();
  if (appEndpoint) {
    const connection = await cdp(appEndpoint);
    try {
      const targets = await connection.send("Target.getTargets");
      const infos = (targets.targetInfos ?? []) as Array<{ type?: string; url?: string; title?: string; targetId?: string }>;
      const app = infos.find((info) => info.type === "page" && (info.title === "Yoraito" || info.url?.includes("app-dist/index.html")));
      if (!app?.targetId) throw new Error("The YoraitoWork window is not available for browser replay.");
      const attached = await connection.send("Target.attachToTarget", { targetId: app.targetId, flatten: true });
      const appSession = String(attached.sessionId);
      let tabId: string | undefined;
      const existing = infos.find((info) => info.type === "page" && info.url?.startsWith(startUrl));
      if (!existing?.targetId) {
        const created = await connection.send("Runtime.evaluate", {
          expression: `window.__OPENWORK_ELECTRON__?.browser?.createTab(${JSON.stringify(startUrl)}, "flow-replay")`,
          awaitPromise: true, returnByValue: true,
        }, appSession);
        tabId = (created.result as { value?: { tabId?: string } } | undefined)?.value?.tabId;
        if (!tabId) throw new Error("The built-in browser did not open a replay tab.");
      }
      const targetId = existing?.targetId ?? await waitForTarget(connection, startUrl);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const page = await connection.send("Target.attachToTarget", { targetId, flatten: true });
      const sessionId = String(page.sessionId);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try { await connection.send("Page.enable", {}, sessionId); await connection.send("Runtime.enable", {}, sessionId); break; }
        catch (error) { if (attempt === 4) throw error; await new Promise((resolve) => setTimeout(resolve, 750)); }
      }
      return {
        connection, sessionId,
        async close() {
          if (tabId) await connection.send("Runtime.evaluate", {
            expression: `window.__OPENWORK_ELECTRON__?.browser?.closeTab(${JSON.stringify(tabId)})`,
            awaitPromise: true, returnByValue: true,
          }, appSession).catch(() => undefined);
          connection.close();
        },
      };
    } catch (error) { connection.close(); throw error; }
  }
  const launched = await chromeEndpoint(endpoint);
  const connection = await cdp(launched.endpoint);
  let targetId = "";
  try {
    const created = await connection.send("Target.createTarget", { url: startUrl || "about:blank" });
    targetId = String(created.targetId ?? "");
    if (!targetId) throw new Error("The browser did not create a replay tab.");
    const attached = await connection.send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = String(attached.sessionId);
    if (!sessionId) throw new Error("The browser did not attach the replay tab.");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { await connection.send("Page.enable", {}, sessionId); await connection.send("Runtime.enable", {}, sessionId); break; }
      catch (error) { if (attempt === 4) throw error; await new Promise((resolve) => setTimeout(resolve, 750)); }
    }
    return {
      connection, sessionId,
      async close() {
        if (targetId) await connection.send("Target.closeTarget", { targetId }).catch(() => undefined);
        connection.close();
        launched.stop();
      },
    };
  } catch (error) { connection.close(); launched.stop(); throw error; }
}


type BrowserDownload = { path: string; filename: string; url: string; bytes: number };
type DownloadProgress = { guid?: string; state?: string; receivedBytes?: number; totalBytes?: number };
type DownloadWillBegin = { guid?: string; url?: string; suggestedFilename?: string };

function downloadWatcher(connection: Awaited<ReturnType<typeof cdp>>, dir: string) {
  const pending = new Map<string, { url: string; filename: string; bytes: number; done: boolean; canceled: boolean }>();
  const off = connection.on((message) => {
    if (message.method === "Browser.downloadWillBegin") {
      const params = message.params as DownloadWillBegin | undefined;
      if (params?.guid && params.suggestedFilename) {
        pending.set(params.guid, { url: String(params.url ?? ""), filename: params.suggestedFilename, bytes: 0, done: false, canceled: false });
      }
    }
    if (message.method === "Browser.downloadProgress") {
      const params = message.params as DownloadProgress | undefined;
      const entry = params?.guid ? pending.get(params.guid) : undefined;
      if (!entry) return;
      entry.bytes = Number(params?.receivedBytes ?? entry.bytes);
      if (params?.state === "completed") entry.done = true;
      if (params?.state === "canceled") entry.canceled = true;
    }
  });
  return {
    async enable() {
      await connection.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir, eventsEnabled: true });
    },
    async finish(timeoutMs = 20_000): Promise<BrowserDownload[]> {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const entries = [...pending.values()];
        if (entries.length && entries.every((entry) => entry.done || entry.canceled)) break;
        if (!entries.length && Date.now() - started > 750) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return [...pending.values()].filter((entry) => entry.done && !entry.canceled).map((entry) => ({
        path: `${dir}/${entry.filename}`, filename: entry.filename, url: entry.url, bytes: entry.bytes,
      }));
    },
    close: off,
  };
}

export const browserRunTool = defineFinanceTool({
  name: "browser.run",
  title: "Replay a browser workflow",
  description: "Replay a recorded browser workflow in the built-in browser. Navigation addresses and field values come only from explicit run inputs; screenshots are written as artifacts.",
  category: "workflow",
  sideEffect: "network",
  inputSchema: z.object({
    steps: z.array(stepSchema).min(1),
    inputs: z.record(z.string(), z.string()).default({}),
    parametersJson: z.string().optional(),
    startUrl: z.string().url().optional(),
    endpoint: z.string().optional(),
    screenshotDir: z.string().min(1).optional(),
    downloadDir: z.string().min(1).optional(),
  }),
  outputSchema: z.object({
    fields: z.record(z.string(), z.string()),
    screenshots: z.array(z.string()),
    steps: z.number().int().nonnegative(),
    downloads: z.array(z.object({ path: z.string(), filename: z.string(), url: z.string(), bytes: z.number().int().nonnegative() })),
  }),
  async run(input) {
    if (input.steps.some((step) => step.kind === "navigate") && !input.startUrl) {
      throw new Error("A start URL is required for a recorded navigation.");
    }
    const values = input.parametersJson ? JSON.parse(input.parametersJson) as Record<string, string> : input.inputs;
    const driver = await openReplayTab(input.startUrl || "about:blank", input.endpoint);
    const connection = driver.connection;
    const sessionId = driver.sessionId;
    const fields: Record<string, string> = {};
    const screenshots: string[] = [];
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { randomUUID } = await import("node:crypto");
    const screenshotDir = input.screenshotDir || join(process.env.YORAITO_RUN_DIR?.trim() || "runs", `browser-${randomUUID()}`);
    const downloadDir = input.downloadDir || join(screenshotDir, "downloads");
    await mkdir(downloadDir, { recursive: true });
    const downloads = downloadWatcher(connection, downloadDir);
    await downloads.enable();
    try {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const state = await connection.send("Runtime.evaluate", { expression: "({ href: location.href, ready: document.readyState, title: document.title, body: document.body?.innerText?.slice(0, 200) ?? '' })", returnByValue: true }, sessionId);
        const value = (state.result as { value?: { href?: string; ready?: string; title?: string; body?: string } } | undefined)?.value;
        const arrived = !input.startUrl || Boolean(value?.href?.startsWith(input.startUrl));
        if (arrived && value?.ready === "complete" && (value?.body?.length ?? 0) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      for (const step of input.steps) {
        if (step.kind === "navigate") {
          // The replay tab was created at the run's start URL; later recorded
          // navigations describe the observed flow, not extra visits.
        } else {
          const found = await connection.send("Runtime.evaluate", { expression: findExpression(step.target), returnByValue: true }, sessionId);
          const result = found.result as { value?: { ok?: boolean; count?: number; candidates?: unknown[] } } | undefined;
          if (!result?.value?.ok) {
            const candidates = JSON.stringify(result?.value?.candidates ?? []);
            const page = await connection.send("Runtime.evaluate", { expression: "({ href: location.href, title: document.title, body: document.body?.innerText?.slice(0, 300) ?? '' })", returnByValue: true }, sessionId);
            const pageValue = (page.result as { value?: { href?: string; title?: string; body?: string } } | undefined)?.value;
            throw new Error(`Browser step ${step.id} could not find ${step.target?.role ?? step.target?.tag ?? "the target"} "${step.target?.name ?? ""}". Matches: ${result?.value?.count ?? 0}. Candidates: ${candidates}. Page: ${JSON.stringify(pageValue)}`);
          }
          const expression = (() => {
            if (step.kind === "click") return domFunction("const element = globalThis.__yoraitoReplayElement; if (element instanceof HTMLElement) element.click(); return { ok: true };");
            if (step.kind === "fill") return domFunction(`const element = globalThis.__yoraitoReplayElement; const value = ${JSON.stringify(values[step.parameter ?? ""] ?? "")}; if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) { const setter = Object.getOwnPropertyDescriptor(element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, "value")?.set; setter?.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); } else if (element instanceof HTMLElement) { element.focus(); document.execCommand("insertText", false, value); } return { ok: true };`);
            if (step.kind === "select") return domFunction(`const element = globalThis.__yoraitoReplayElement; const value = ${JSON.stringify(values[step.parameter ?? ""] ?? "")}; if (element instanceof HTMLSelectElement) { element.value = value; element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); } return { ok: true };`);
            if (step.kind === "key") return domFunction(`const element = globalThis.__yoraitoReplayElement; const key = ${JSON.stringify(step.key ?? "Enter")}; element.focus(); element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); element.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true })); return { ok: true };`);
            return domFunction(`const element = globalThis.__yoraitoReplayElement; const value = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? element.value : element.textContent || ""; return { ok: true, value };`);
          })();
          const executed = await connection.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
          const executedResult = executed.result as { value?: { ok?: boolean; value?: string }; exceptionDetails?: { text?: string } } | undefined;
          if (executedResult?.exceptionDetails) throw new Error(`Browser step ${step.id} failed: ${executedResult.exceptionDetails.text ?? "page error"}`);
          if (step.kind === "extract") fields[step.field ?? `field_${step.id}`] = String(executedResult?.value?.value ?? "");
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        {
          let shot: Record<string, unknown> | undefined;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try { shot = await connection.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false }, sessionId); break; }
            catch (error) {
              if (attempt === 2 || !(error instanceof Error) || !error.message.includes("Not attached")) throw error;
              await new Promise((resolve) => setTimeout(resolve, 200));
            }
          }
          if (!shot) throw new Error("Browser screenshot failed.");
          const path = join(screenshotDir, `step-${step.id}.png`);
          await writeFile(path, Buffer.from(String(shot.data ?? ""), "base64"));
          screenshots.push(path);
        }
      }
      return { fields, screenshots, steps: input.steps.length, downloads: await downloads.finish() };
    } finally {
      downloads.close();
      await driver.close().catch(() => undefined);
    }
  },
});



const actionSchema = z.object({
  kind: z.enum(["click", "fill", "select", "key", "check", "scroll", "attach"]),
  target: targetSchema.optional(),
  value: z.string().optional(),
  key: z.enum(["Enter", "Tab", "Escape"]).optional(),
  checked: z.boolean().optional(),
  files: z.array(z.string().min(1)).min(1).max(10).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  deltaY: z.number().optional(),
});

export const browserActionsTool = defineFinanceTool({
  name: "browser.actions",
  title: "Replay browser actions",
  description: "Replay a captured sequence of browser actions in the built-in browser. Targets come from accessible role/name descriptors, not transient refs.",
  category: "workflow",
  sideEffect: "network",
  inputSchema: z.object({
    startUrl: z.string().url(),
    actions: z.array(actionSchema).min(1),
    endpoint: z.string().optional(),
    screenshotDir: z.string().min(1).optional(),
    downloadDir: z.string().min(1).optional(),
  }),
  outputSchema: z.object({
    screenshots: z.array(z.string()), steps: z.number().int().nonnegative(),
    downloads: z.array(z.object({ path: z.string(), filename: z.string(), url: z.string(), bytes: z.number().int().nonnegative() })),
  }),
  async run(input) {
    const driver = await openReplayTab(input.startUrl, input.endpoint);
    const connection = driver.connection;
    const sessionId = driver.sessionId;
    const screenshots: string[] = [];
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { randomUUID } = await import("node:crypto");
    const screenshotDir = input.screenshotDir || join(process.env.YORAITO_RUN_DIR?.trim() || "runs", `browser-actions-${randomUUID()}`);
    const downloadDir = input.downloadDir || join(screenshotDir, "downloads");
    await mkdir(downloadDir, { recursive: true });
    const downloads = downloadWatcher(connection, downloadDir);
    await downloads.enable();
    try {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const state = await connection.send("Runtime.evaluate", { expression: "({ href: location.href, ready: document.readyState, body: document.body?.innerText?.slice(0, 100) ?? '' })", returnByValue: true }, sessionId);
        const value = (state.result as { value?: { href?: string; ready?: string; body?: string } } | undefined)?.value;
        if (value?.href?.startsWith(input.startUrl) && value.ready === "complete" && (value.body?.length ?? 0) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      for (const [index, action] of input.actions.entries()) {
        if (action.kind === "scroll") {
          await connection.send("Runtime.evaluate", { expression: `window.scrollTo(${Number(action.x ?? 0)}, ${Number(action.y ?? 0) + Number(action.deltaY ?? 0)});`, returnByValue: true }, sessionId);
          const path = join(screenshotDir, `action-${index + 1}.png`);
          const shot = await connection.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false }, sessionId);
          await writeFile(path, Buffer.from(String(shot.data ?? ""), "base64"));
          screenshots.push(path);
          continue;
        }
        const found = await connection.send("Runtime.evaluate", { expression: findExpression(action.target), returnByValue: true }, sessionId);
        const result = found.result as { value?: { ok?: boolean; count?: number; candidates?: unknown[] } } | undefined;
        if (!result?.value?.ok) throw new Error(`Browser action ${index + 1} could not find the target (${result?.value?.count ?? 0} matches).`);
        const expression = (() => {
          if (action.kind === "click") return domFunction("const element = globalThis.__yoraitoReplayElement; if (element instanceof HTMLElement) element.click(); return { ok: true };");
          if (action.kind === "fill") return domFunction(`const element = globalThis.__yoraitoReplayElement; const value = ${JSON.stringify(action.value ?? "")}; if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) { const setter = Object.getOwnPropertyDescriptor(element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, "value")?.set; setter?.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); } return { ok: true };`);
          if (action.kind === "select") return domFunction(`const element = globalThis.__yoraitoReplayElement; const value = ${JSON.stringify(action.value ?? "")}; if (element instanceof HTMLSelectElement) { element.value = value; element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); } return { ok: true };`);
          if (action.kind === "check") return domFunction(`const element = globalThis.__yoraitoReplayElement; if (element instanceof HTMLInputElement) { element.checked = ${Boolean(action.checked)}; element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); } return { ok: true };`);
          if (action.kind === "attach") return domFunction("return { ok: true };");
          return domFunction(`const element = globalThis.__yoraitoReplayElement; const key = ${JSON.stringify(action.key ?? "Enter")}; element.focus(); element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); element.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true })); return { ok: true };`);
        })();
        const executed = await connection.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
        if ((executed.result as { exceptionDetails?: unknown } | undefined)?.exceptionDetails) throw new Error(`Browser action ${index + 1} failed.`);
        await new Promise((resolve) => setTimeout(resolve, 200));
        let shot: Record<string, unknown> | undefined;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try { shot = await connection.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false }, sessionId); break; }
          catch (error) { if (attempt === 2) throw error; await new Promise((resolve) => setTimeout(resolve, 200)); }
        }
        const path = join(screenshotDir, `action-${index + 1}.png`);
        await writeFile(path, Buffer.from(String(shot?.data ?? ""), "base64"));
        screenshots.push(path);
      }
      return { screenshots, steps: input.actions.length, downloads: await downloads.finish() };
    } finally { downloads.close(); await driver.close().catch(() => undefined); }
  },
});

export const browserOperations: FinanceTool[] = [browserRunTool, browserActionsTool];
