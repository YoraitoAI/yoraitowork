// A stand-in for the YoraitoWork finance server: each tool call answers with what it was asked and the parts of its
// environment the workbench is responsible for, so a test can see what the server would have been given.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "fake-finance", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  if (name === "finance_flow_resume") return { isError: true, content: [{ type: "text", text: "Run r1 is not waiting for approval." }] };
  // A reply past the MCP SDK's 10 MB default, as a big month's flow run is.
  if (name === "fake_big_reply") return { content: [{ type: "text", text: JSON.stringify({ rows: "x".repeat(12 * 1024 * 1024) }) }] };
  // More on stderr than a pipe holds, before answering.
  if (name === "fake_noisy") {
    for (let i = 0; i < 300; i += 1) process.stderr.write(`${"log line ".repeat(100)}\n`);
    return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] };
  }
  // Dies mid-call after saying why.
  if (name === "fake_dies") {
    process.stderr.write("out of memory reading Delivered Orders\n");
    setTimeout(() => process.exit(3), 20);
    return new Promise(() => {});
  }
  const env = {
    flowDir: process.env.YORAITO_FLOW_DIR,
    actor: process.env.YORAITO_ACTOR_NAME,
    roles: process.env.YORAITO_ACTOR_ROLES,
    surface: process.env.YORAITO_MODEL_SURFACE,
    tallyCompany: process.env.YORAITO_TALLY_COMPANY,
  };
  return { content: [{ type: "text", text: JSON.stringify({ tool: name, args, env }) }] };
});
await server.connect(new StdioServerTransport());
