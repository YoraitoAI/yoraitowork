import { spawn } from "node:child_process";
import { createServer } from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createOpencodeClient } from "@opencode-ai/sdk/v2/client";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sidecar = resolve(appRoot, "src/finance/mcp/server.ts");
const opencode = process.env.OPENCODE_BIN?.trim();
if (!opencode) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Set OPENCODE_BIN." }, null, 2));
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

const draftFlow = {
  schemaVersion: 1,
  id: "chat-drafted-revenue",
  name: "Chat drafted revenue",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
  inputSlots: [{ name: "orders", label: "Orders", required: true }, { name: "outputPath", label: "Workbook", required: true }],
  steps: [
    { id: "read", op: "table.read", input: { content: "{{inputs.orders}}", headerRow: 3 } },
    { id: "sheet", op: "table.to_rows", needs: ["read"], input: { table: "{{steps.read}}" } },
    { id: "write", op: "workbook.write", needs: ["sheet"], input: { path: "{{inputs.outputPath}}", sheets: [{ name: "Orders", header: true, rows: "{{steps.sheet.rows}}" }] } },
  ],
};

let calls = 0;
const modelPort = await freePort();
const model = createServer(async (req, res) => {
  if (!req.url?.includes("/chat/completions")) { res.writeHead(404).end(); return; }
  let body = ""; for await (const chunk of req) body += chunk;
  calls += 1;
  const payload = JSON.parse(body || "{}");
  const tools = Array.isArray(payload.tools) ? payload.tools : [];
  const tool = tools.find((entry) => String(entry?.function?.name ?? "").includes("flow_draft"));
  const hasToolResult = Array.isArray(payload.messages) && payload.messages.some((message) => message.role === "tool");
  const id = `chatcmpl-flow-${calls}`;
  const created = Math.floor(Date.now() / 1000);
  const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: payload.model ?? "fake", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  if (!hasToolResult && tool) {
    send({ role: "assistant", tool_calls: [{ index: 0, id: "call_flow_draft", type: "function", function: { name: tool.function.name, arguments: JSON.stringify({ flow: draftFlow }) } }] });
    send({}, "tool_calls");
  } else {
    send({ role: "assistant", content: "Draft flow validated." });
    send({}, "stop");
  }
  res.write("data: [DONE]\n\n"); res.end();
});
await new Promise((resolveListen) => model.listen(modelPort, "127.0.0.1", resolveListen));

const port = await freePort();
const root = mkdtempSync(join(tmpdir(), "yoraito-flow-chat-"));
const config = join(root, "opencode.json");
writeFileSync(config, JSON.stringify({
  provider: { fake: { npm: "@ai-sdk/openai-compatible", name: "Fake flow model", options: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: "local" }, models: { "flow-tool": { name: "Flow tool" } } } },
  mcp: { "yoraito-finance": { type: "local", command: [process.execPath, sidecar] } },
}, null, 2));
const engine = spawn(opencode, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, env: { ...process.env, OPENCODE_CONFIG: config, OPENCODE_SERVER_USERNAME: "opencode", OPENCODE_SERVER_PASSWORD: "secret", OPENCODE_DB: join(root, "opencode.db") }, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; engine.stdout.on("data", (chunk) => { log += chunk; }); engine.stderr.on("data", (chunk) => { log += chunk; });
const client = createOpencodeClient({ baseUrl: `http://127.0.0.1:${port}`, directory: root, headers: { Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}` }, responseStyle: "data", throwOnError: true });

try {
  for (let attempt = 0; attempt < 120; attempt += 1) { try { await client.global.health(); break; } catch { await new Promise((resolveWait) => setTimeout(resolveWait, 250)); } }
  const session = await client.session.create({ title: "Flow authoring E2E" });
  await client.session.prompt({
    sessionID: session.id,
    model: { providerID: "fake", modelID: "flow-tool" },
    parts: [{ type: "text", text: "Draft a revenue flow with read, table-to-rows, and workbook output using the finance flow draft tool." }],
  });
  const messages = await client.session.messages({ sessionID: session.id, limit: 50 });
  const part = messages.flatMap((message) => message.parts ?? []).find((entry) => entry.type === "tool" && String(entry.tool ?? "").includes("flow_draft"));
  if (!part) throw new Error(`No flow draft tool call: ${JSON.stringify(messages).slice(0, 3000)}`);
  if (part.state?.status !== "completed") throw new Error(`Flow draft tool did not complete: ${JSON.stringify(part.state)}`);
  const output = JSON.parse(String(part.state.output ?? "{}"));
  if (output.ok !== true || typeof output.hash !== "string") throw new Error(`Unexpected draft output: ${part.state.output}`);
  console.log(JSON.stringify({ ok: true, modelCalls: calls, toolName: part.tool, draftOk: output.ok, draftHash: output.hash }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), log: log.slice(-3000) }, null, 2));
  process.exitCode = 1;
} finally {
  engine.kill("SIGTERM"); model.close(); await new Promise((resolveWait) => setTimeout(resolveWait, 500)); engine.kill("SIGKILL"); rmSync(root, { recursive: true, force: true });
}
