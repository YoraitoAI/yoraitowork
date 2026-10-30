import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, "..");
const sidecar = resolve(appRoot, "src/finance/mcp/server.ts");
const bin = process.env.OPENCODE2_BIN?.trim();
if (!bin) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Set OPENCODE2_BIN to an OpenCode v2 binary." }, null, 2));
  process.exit(0);
}

const freePort = () => new Promise((resolvePort, reject) => {
  const server = net.createServer();
  server.unref();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") return reject(new Error("No free port"));
    const port = address.port;
    server.close(() => resolvePort(port));
  });
});

const port = await freePort();
const root = mkdtempSync(join(tmpdir(), "yoraito-engine-e2e-"));
mkdirSync(join(root, "config"), { recursive: true });
const password = "yoraito-e2e-secret";
const baseUrl = `http://127.0.0.1:${port}`;
const auth = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
const child = spawn(bin, ["serve", "--hostname", "127.0.0.1", "--port", String(port), "--log-level", "error"], {
  cwd: root,
  env: {
    ...process.env,
    OPENCODE_PASSWORD: password,
    OPENCODE_DB: join(root, "opencode.db"),
    OPENCODE_CONFIG_DIR: join(root, "config"),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderr += chunk; });

const request = async (path, init = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { authorization: auth, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, text };
};

const waitFor = async (label, fn, timeoutMs = 30_000) => {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
      last = "condition not met";
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  throw new Error(`${label} timed out: ${last}\n${stderr.slice(-2000)}`);
};

try {
  await waitFor("engine health", async () => (await request("/api/mcp")).status === 200);
  const directory = encodeURIComponent(root);
  const config = {
    type: "local",
    command: [process.execPath, sidecar],
    timeout: { startup: 30_000, catalog: 30_000, execution: 30_000 },
  };
  const put = await request(`/api/experimental/mcp/yoraito-finance?location%5Bdirectory%5D=${directory}`, {
    method: "PUT",
    body: JSON.stringify({ config }),
  });
  assert.equal(put.status, 204, `MCP registration returned ${put.status}: ${put.text}`);
  const connected = await waitFor("finance MCP connection", async () => {
    const status = await request(`/api/mcp?location%5Bdirectory%5D=${directory}`);
    const entry = status.json?.data?.find((item) => item.name === "yoraito-finance");
    return entry?.status?.status === "connected" ? entry : null;
  }, 30_000);
  console.log(JSON.stringify({ ok: true, engine: "opencode2", port, financeMcp: connected, sidecar }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), stderr: stderr.slice(-4000) }, null, 2));
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  child.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
}
