import { z } from "zod";

export type FinanceToolSideEffect = "read" | "propose" | "write" | "network";

export type FinanceTool = {
  name: string;
  title: string;
  description: string;
  category: "statements" | "reconciliation" | "calculation" | "model";
  sideEffect: FinanceToolSideEffect;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  run(input: unknown): Promise<unknown>;
};

export type FinanceToolDescriptor = {
  name: string;
  title: string;
  description: string;
  category: FinanceTool["category"];
  sideEffect: FinanceToolSideEffect;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
};

export type McpToolDescriptor = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

type ToolConfig<TInput, TOutput> = {
  name: string;
  title: string;
  description: string;
  category: FinanceTool["category"];
  sideEffect: FinanceToolSideEffect;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  run: (input: TInput) => Promise<TOutput>;
};

const NAME = /^finance\.[a-z0-9_.]+$/;

export function defineFinanceTool<TInput, TOutput>(config: ToolConfig<TInput, TOutput>): FinanceTool {
  if (!NAME.test(config.name)) throw new Error(`Invalid finance tool name: ${config.name}`);
  return {
    name: config.name,
    title: config.title,
    description: config.description,
    category: config.category,
    sideEffect: config.sideEffect,
    inputSchema: config.inputSchema,
    outputSchema: config.outputSchema,
    async run(input: unknown): Promise<unknown> {
      const parsedInput = config.inputSchema.parse(input);
      const output = await config.run(parsedInput);
      return config.outputSchema.parse(output);
    },
  };
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  try {
    return z.toJSONSchema(schema) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export class FinanceToolRegistry {
  private readonly tools = new Map<string, FinanceTool>();

  register(tool: FinanceTool): void {
    if (this.tools.has(tool.name)) throw new Error(`Duplicate finance tool: ${tool.name}`);
    this.tools.set(tool.name, tool);
  }

  get(name: string): FinanceTool | undefined {
    return this.tools.get(name);
  }

  list(): FinanceToolDescriptor[] {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      category: tool.category,
      sideEffect: tool.sideEffect,
      inputSchema: jsonSchema(tool.inputSchema),
      outputSchema: jsonSchema(tool.outputSchema),
    }));
  }

  mcpTools(): McpToolDescriptor[] {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: jsonSchema(tool.inputSchema),
    }));
  }

  async call(name: string, input: unknown): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Unknown finance tool: ${name}`);
    return tool.run(input);
  }
}
