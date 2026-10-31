import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { createFinanceToolRegistry } from "../tools";
import { MemoryRecipeStore } from "../recipes/memory-store";
import { FileRecipeStore } from "../recipes/file-store";

const SERVER = { name: "yoraito-finance", version: "0.1.0" } as const;

/**
 * The same registry the UI, recipes, and copilot use, exposed as MCP tools.
 * Read tools are safe by default; write tools must carry a propose/approve label.
 */
export function createFinanceMcpServer(): McpServer {
  const server = new McpServer(SERVER);
  const recipeDir = process.env.YORAITO_RECIPE_DIR?.trim();
  const financeTools = createFinanceToolRegistry({
    recipeStore: recipeDir ? new FileRecipeStore(recipeDir) : new MemoryRecipeStore(),
  });
  for (const descriptor of financeTools.list()) {
    const tool = financeTools.get(descriptor.name);
    if (!tool) continue;
    const inputSchema = tool.inputSchema instanceof z.ZodObject ? tool.inputSchema.shape : {};
    // MCP tool names are projected to the portable [A-Za-z0-9_-] alphabet.
    // Dots stay the registry's internal identity; the UI maps projected names
    // back with financeToolName().
    const mcpName = descriptor.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    server.registerTool(
      mcpName,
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
