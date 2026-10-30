import { spawn } from "node:child_process";
import { createServer } from "node:http";
import net from "node:net";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createOpencodeClient } from "@opencode-ai/sdk/v2/client";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, "..");
const sidecar = resolve(appRoot, "src/finance/mcp/server.ts");
const opencode = process.env.OPENCODE_BIN?.trim();
if (!opencode) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Set OPENCODE_BIN to an OpenCode binary." }, null, 2));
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

const toolArguments = { revenue: 1_000_000, cogs: 600_000, accounts_receivable: 120_000, inventory: 80_000, accounts_payable: 70_000 };
let calls = 0;
let selectedTool = "";
const modelPort = await freePort();
const model = createServer(async (req, res) => {
  if (!req.url?.includes("/chat/completions")) {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  calls += 1;
  const payload = JSON.parse(body || "{}");
  const tools = Array.isArray(payload.tools) ? payload.tools : [];
  const tool = tools.find((entry) => String(entry?.function?.name ?? "").includes("working_capital"));
  if (tool) selectedTool = tool.function.name;
  const hasToolResult = Array.isArray(payload.messages) && payload.messages.some((message) => message.role === "tool");
  const id = `chatcmpl-fake-${calls}`;
  const created = Math.floor(Date.now() / 1000);
  const responseModel = payload.model ?? "fake";

  if (payload.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({
      id, object: "chat.completion.chunk", created, model: responseModel,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`);
    if (!hasToolResult && tool) {
      send({ role: "assistant", tool_calls: [{
        index: 0, id: "call_finance_1", type: "function",
        function: { name: tool.function.name, arguments: JSON.stringify(toolArguments) },
      }] });
      send({}, "tool_calls");
    } else {
      send({ role: "assistant", content: "The finance tool returned the cash conversion cycle." });
      send({}, "stop");
    }
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }

  const message = !hasToolResult && tool
    ? { role: "assistant", content: null, tool_calls: [{ id: "call_finance_1", type: "function", function: { name: tool.function.name, arguments: JSON.stringify(toolArguments) } }] }
    : { role: "assistant", content: "The finance tool returned the cash conversion cycle." };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({
    id, object: "chat.completion", created, model: responseModel,
    choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }));
});
await new Promise((resolveListen) => model.listen(modelPort, "127.0.0.1", resolveListen));

const port = await freePort();
const root = mkdtempSync(join(tmpdir(), "yoraito-chat-e2e-"));
const config = join(root, "opencode.json");
writeFileSync(config, JSON.stringify({
  provider: {
    fake: {
      npm: "@ai-sdk/openai-compatible",
      name: "Fake tool model",
      options: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: "local-test" },
      models: { "fake-tool": { name: "Fake tool model" } },
    },
  },
  mcp: {
    "yoraito-finance": { type: "local", command: [process.execPath, sidecar] },
  },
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
});
let engineLog = "";
engine.stdout.on("data", (chunk) => { engineLog += chunk; });
engine.stderr.on("data", (chunk) => { engineLog += chunk; });

const client = createOpencodeClient({
  baseUrl: `http://127.0.0.1:${port}`,
  directory: root,
  headers: { Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}` },
  responseStyle: "data",
  throwOnError: true,
});

try {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      await client.global.health();
      break;
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
  }
  const session = await client.session.create({ title: "Finance chat E2E" });
  await client.session.prompt({
    sessionID: session.id,
    model: { providerID: "fake", modelID: "fake-tool" },
    parts: [{ type: "text", text: "Use the working capital tool with revenue 1000000, cogs 600000, receivables 120000, inventory 80000, payables 70000." }],
  });
  const messages = await client.session.messages({ sessionID: session.id, limit: 50 });
  const text = JSON.stringify(messages);
  const toolPart = messages
    .flatMap((message) => message.parts ?? [])
    .find((part) => part.type === "tool" && part.tool?.includes("working_capital"));
  if (!toolPart) throw new Error(`No finance tool part in messages:\n${text.slice(0, 4000)}`);
  if (toolPart.state?.status !== "completed") throw new Error(`Finance tool did not complete: ${JSON.stringify(toolPart.state)}`);
  const output = JSON.parse(String(toolPart.state.output ?? "{}"));
  if (typeof output.cash_conversion_cycle !== "number") throw new Error(`Unexpected tool output: ${toolPart.state.output}`);
  console.log(JSON.stringify({
    ok: true,
    modelCalls: calls,
    selectedTool,
    toolName: toolPart.tool,
    cashConversionCycle: output.cash_conversion_cycle,
    textReply: text.includes("cash conversion cycle"),
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    modelCalls: calls,
    selectedTool,
    engineLog: engineLog.slice(-4000),
  }, null, 2));
  process.exitCode = 1;
} finally {
  engine.kill("SIGTERM");
  model.close();
  await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  engine.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
}
