import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createOpencodeClient } from "@opencode-ai/sdk/v2/client";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, "..");
const opencode = process.env.OPENCODE_BIN?.trim();
const model = process.env.YORAITO_LIVE_MODEL?.trim() || "qwen2.5:3b";
const baseURL = process.env.YORAITO_LIVE_BASE_URL?.trim() || "http://127.0.0.1:11434/v1";
const sidecar = process.env.YORAITO_FINANCE_SIDECAR?.trim()
  || resolve(appRoot, "../desktop/dist-electron/mac-arm64/YoraitoWork.app/Contents/Resources/finance-mcp/server.mjs");

if (!process.env.YORAITO_LIVE_MODEL || !opencode) {
  console.log(JSON.stringify({
    ok: true,
    skipped: true,
    reason: "Set YORAITO_LIVE_MODEL and OPENCODE_BIN to run the live local-model test.",
  }, null, 2));
  process.exit(0);
}
if (!existsSync(sidecar)) throw new Error(`Packaged finance sidecar not found: ${sidecar}`);

const port = 9557;
const root = mkdtempSync(join(tmpdir(), "yoraito-live-model-"));
const config = join(root, "opencode.json");
writeFileSync(config, JSON.stringify({
  provider: {
    ollama: {
      npm: "@ai-sdk/openai-compatible",
      name: "Local model",
      options: { baseURL, apiKey: "local" },
      models: { [model]: { name: model, tool_call: true } },
    },
  },
  mcp: { "yoraito-finance": { type: "local", command: [process.execPath, sidecar] } },
}, null, 2));

const engine = spawn(opencode, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: root,
  env: {
    ...process.env,
    OPENCODE_CONFIG: config,
    OPENCODE_SERVER_USERNAME: "opencode",
    OPENCODE_SERVER_PASSWORD: "secret",
    OPENCODE_DB: join(root, "opencode.db"),
  },
  stdio: ["ignore", "pipe", "pipe"],
  detached: process.platform !== "win32",
});
let log = "";
engine.stdout.on("data", (chunk) => { log += chunk; });
engine.stderr.on("data", (chunk) => { log += chunk; });

const client = createOpencodeClient({
  baseUrl: `http://127.0.0.1:${port}`,
  directory: root,
  headers: { Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}` },
  responseStyle: "data",
  throwOnError: true,
});

try {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      await client.global.health();
      break;
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 500));
    }
  }
  const session = await client.session.create({ title: "Live local model finance test" });
  await client.session.prompt({
    sessionID: session.id,
    model: { providerID: "ollama", modelID: model },
    parts: [{
      type: "text",
      text: "You must call the function named yoraito-finance_finance_analysis_working_capital. "
        + "Call it now with arguments {revenue:1000000,cogs:600000,accounts_receivable:120000,inventory:80000,accounts_payable:70000}. "
        + "Do not compute it yourself.",
    }],
  });
  const messages = await client.session.messages({ sessionID: session.id, limit: 50 });
  const part = messages.flatMap((message) => message.parts ?? [])
    .find((entry) => entry.type === "tool" && String(entry.tool ?? "").includes("working_capital"));
  if (!part) throw new Error(`No live finance tool call in messages: ${JSON.stringify(messages).slice(0, 4000)}`);
  if (part.state?.status !== "completed") throw new Error(`Live tool did not complete: ${JSON.stringify(part.state)}`);
  const output = JSON.parse(String(part.state.output ?? "{}"));
  if (output.cash_conversion_cycle !== 50) throw new Error(`Unexpected live tool output: ${part.state.output}`);
  console.log(JSON.stringify({
    ok: true,
    model,
    baseURL,
    toolName: part.tool,
    cashConversionCycle: output.cash_conversion_cycle,
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    log: log.slice(-4000),
  }, null, 2));
  process.exitCode = 1;
} finally {
  const signal = (name) => {
    try {
      if (process.platform === "win32" || !engine.pid) engine.kill(name);
      else process.kill(-engine.pid, name);
    } catch {
      // already exited
    }
  };
  signal("SIGTERM");
  await new Promise((resolveWait) => setTimeout(resolveWait, 800));
  signal("SIGKILL");
  rmSync(root, { recursive: true, force: true });
}
