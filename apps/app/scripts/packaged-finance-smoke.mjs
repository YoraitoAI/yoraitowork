import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const appPath = process.env.YORAITO_APP_PATH?.trim();
if (!appPath) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Set YORAITO_APP_PATH to a built .app bundle." }, null, 2));
  process.exit(0);
}
const executable = process.env.YORAITO_APP_EXECUTABLE?.trim()
  || join(appPath, "Contents", "MacOS", "YoraitoWork");
if (!existsSync(executable)) throw new Error(`Electron executable not found: ${executable}`);
const resources = join(appPath, "Contents", "Resources");
const sidecar = join(resources, "finance-mcp", "server.mjs");
const root = mkdtempSync(join(tmpdir(), "yoraito-packaged-smoke-"));
const smokeHome = process.env.YORAITO_SMOKE_HOME?.trim() || join(root, "home");
const userData = process.env.YORAITO_USER_DATA?.trim() || join(root, "userdata");
const port = 9345;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const child = spawn(executable, [], {
  env: {
    ...process.env,
    HOME: smokeHome,
    OPENWORK_ELECTRON_USERDATA: userData,
    OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: String(port),
    OPENWORK_ELECTRON_USE_MOCK_KEYCHAIN: "1",
    YORAITO_TEST_SUPPRESS_DIALOGS: "1",
    OPENWORK_ELECTRON_DISABLE_PROTOCOL_REGISTRATION: "1",
  },
  stdio: "ignore",
  detached: process.platform !== "win32",
});

let socket;
const evaluate = (expression) => new Promise((resolve, reject) => {
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== 1) return;
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result?.result?.value);
  };
  socket.onerror = reject;
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
});
const screenshot = () => new Promise((resolve, reject) => {
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== 2) return;
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result?.data);
  };
  socket.onerror = reject;
  socket.send(JSON.stringify({ id: 2, method: "Page.captureScreenshot", params: { format: "png" } }));
});

try {
  let targets;
  for (let attempt = 0; attempt < 120; attempt++) {
    await wait(1000);
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (targets.some((target) => target.type === "page")) break;
    } catch {
      // app is still booting
    }
  }
  const target = targets?.find((candidate) => candidate.type === "page" && candidate.url.includes("app-dist"))
    ?? targets?.find((candidate) => candidate.type === "page");
  if (!target) throw new Error("Electron renderer did not expose a page target");

  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

  let body = "";
  for (let attempt = 0; attempt < 60; attempt++) {
    body = await evaluate("document.body.innerText");
    if (/YoraitoWork/.test(body) && /What do you need done/.test(body)) break;
    await wait(1000);
  }
  if (!/YoraitoWork/.test(body)) throw new Error("chat shell did not render");
  if (!/Local/.test(body) || /Sign in/.test(body)) throw new Error("YoraitoWork rendered a cloud sign-in state");

  const workspace = await evaluate(`(async () => {
    const bridge = window.__OPENWORK_ELECTRON__;
    if (!bridge?.invokeDesktop) return null;
    return await bridge.invokeDesktop("workspaceBootstrap");
  })()`);
  const workspacePath = workspace?.workspaces?.[0]?.path ?? "";
  if (!workspacePath.includes("YoraitoWork")) throw new Error("default YoraitoWork workspace was not created");
  if (!existsSync(join(workspacePath, "opencode.jsonc"))) throw new Error("workspace opencode config was not created");

  await wait(8000);
  const processes = execFileSync("ps", ["ax", "-o", "command="], { encoding: "utf8" });
  const financeMcpProcess = processes.split("\n").find((line) => line.trim().startsWith(executable) && line.includes("finance-mcp/server.mjs")) ?? "";
  if (!financeMcpProcess) throw new Error("finance MCP sidecar did not start");

  const appPids = processes.split("\n")
    .filter((line) => line.includes("YoraitoWork.app"))
    .map((line) => line.trim().split(/\s+/)[0]);
  const network = appPids.flatMap((pid) => {
    try {
      return execFileSync("lsof", ["-nP", "-a", "-p", pid, "-iTCP", "-sTCP:ESTABLISHED"], { encoding: "utf8" })
        .split("\n")
        .filter((line) => line && !/127\.0\.0\.1|\[::1\]|localhost/.test(line) && !line.startsWith("COMMAND"));
    } catch {
      return [];
    }
  });
  if (network.length > 0) throw new Error(`YoraitoWork opened non-loopback connections: ${network.join(" | ").slice(0, 1000)}`);

  const image = await screenshot();
  if (image) writeFileSync("/tmp/yoraito-packaged.png", Buffer.from(image, "base64"));
  console.log(JSON.stringify({
    ok: true,
    appPath,
    executable,
    sidecar,
    sidecarExists: existsSync(sidecar),
    workspacePath,
    financeMcpStarted: true,
    financeMcpProcess: financeMcpProcess.slice(0, 500),
    nonLoopbackConnections: network.length,
    body: body.slice(0, 700),
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exitCode = 1;
} finally {
  socket?.close();
  const signal = (name) => {
    try {
      if (process.platform === "win32" || !child.pid) child.kill(name);
      else process.kill(-child.pid, name);
    } catch {
      // process already exited
    }
  };
  signal("SIGTERM");
  await wait(1200);
  signal("SIGKILL");
}
