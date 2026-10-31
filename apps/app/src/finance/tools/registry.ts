import { z } from "zod";

export type FinanceToolSideEffect = "read" | "propose" | "write" | "network" | "artifact";
export type FinanceToolExposure = "flow" | "agent" | "internal";

export type FinanceTool = {
  name: string;
  title: string;
  description: string;
  category: "statements" | "reconciliation" | "calculation" | "model" | "data" | "workflow" | "artifact";
  sideEffect: FinanceToolSideEffect;
  exposure: FinanceToolExposure;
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
  exposure: FinanceToolExposure;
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
  exposure?: FinanceToolExposure;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  run: (input: TInput) => Promise<TOutput>;
};

const NAME = /^(?:finance\.)?[a-z][a-z0-9_.]*$/;

/**
 * Transitional exposure split. Domain operations stay callable by the flow
 * runner and UI, but are not advertised to the model as individual tools.
 */
export function defaultExposure(name: string): FinanceToolExposure {
  if (name.startsWith("finance.flow.")) return "flow";
  if (!name.startsWith("finance.")) return "internal";
  // Reusable analysis calculations remain callable by the agent. Legacy
  // process-shaped tools are internal operations for flows now.
  if (name.startsWith("finance.analysis.")) return "agent";
  if (/^finance\.(statement|bank_rec|calculation|local_model|recipe)\./.test(name)) return "internal";
  return "agent";
}

export function defineFinanceTool<TInput, TOutput>(config: ToolConfig<TInput, TOutput>): FinanceTool {
  if (!NAME.test(config.name)) throw new Error(`Invalid finance tool name: ${config.name}`);
  return {
    name: config.name,
    title: config.title,
    description: config.description,
    category: config.category,
    sideEffect: config.sideEffect,
    exposure: config.exposure ?? defaultExposure(config.name),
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
      exposure: tool.exposure,
      inputSchema: jsonSchema(tool.inputSchema),
      outputSchema: jsonSchema(tool.outputSchema),
    }));
  }

  mcpTools(): McpToolDescriptor[] {
    return this.modelFacingTools().map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: jsonSchema(tool.inputSchema),
    }));
  }

  modelFacingTools(): FinanceTool[] {
    return [...this.tools.values()].filter((tool) => tool.exposure === "flow" || tool.exposure === "agent");
  }

  async call(name: string, input: unknown): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Unknown finance tool: ${name}`);
    return tool.run(input);
  }
}
