import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

export const humanStepTool = defineFinanceTool({
  name: "human.step",
  title: "Pause for a person",
  description: "Pause a flow for a human action such as sign-in, judgment, handoff, or review. The flow resumes only after the approval gate is approved.",
  category: "workflow",
  sideEffect: "write",
  exposure: "internal",
  inputSchema: z.object({
    prompt: z.string().min(1).max(2_000),
    instructions: z.string().max(8_000).optional(),
  }),
  outputSchema: z.object({ ok: z.boolean(), prompt: z.string(), acknowledgedAt: z.string() }),
  async run(input) {
    return { ok: true, prompt: input.prompt, acknowledgedAt: new Date().toISOString() };
  },
});

export const humanOperations: FinanceTool[] = [humanStepTool];
