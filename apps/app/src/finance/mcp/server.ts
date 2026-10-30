import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { financeTools } from "../tools";

const SERVER = { name: "yoraito-finance", version: "0.1.0" } as const;

/**
 * The same registry the UI, recipes, and copilot use, exposed as MCP tools.
 * Read tools are safe by default; write tools must carry a propose/approve label.
 */
export function createFinanceMcpServer(): McpServer {
  const server = new McpServer(SERVER);
  for (const descriptor of financeTools.list()) {
    const tool = financeTools.get(descriptor.name);
    if (!tool) continue;
    const inputSchema = tool.inputSchema instanceof z.ZodObject ? tool.inputSchema.shape : {};
    server.registerTool(
      descriptor.name,
      { description: descriptor.description, inputSchema },
      async (args: unknown) => {
        try {
          const result = await financeTools.call(descriptor.name, args);
          return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Finance tool failed." }],
          };
        }
      },
    );
  }
  return server;
}

if (typeof process !== "undefined" && process.argv[1] && /(?:^|\/)server\.(?:ts|mjs|js)$/.test(process.argv[1])) {
  const server = createFinanceMcpServer();
  await server.connect(new StdioServerTransport());
}
