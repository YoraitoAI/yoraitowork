import { z } from "zod";
import { captureToFlow } from "../capture/to-flow";
import { captureSessionTools } from "../capture/session-capture";
import { flowDefinitionSchema, type FlowInputSlot } from "../flows/schema";
import { hashFlow } from "../flows/runner";
import { defineFinanceTool, type FinanceTool, type FinanceToolRegistry } from "./registry";
import type { FlowDraftStore } from "../flows/store";

const callSchema = z.object({
  callId: z.string(), tool: z.string(), operation: z.string().optional(), status: z.literal("completed"),
  input: z.record(z.string(), z.unknown()), output: z.unknown().optional(), inputHash: z.string(), outputHash: z.string().optional(),
  startedAt: z.string().optional(), finishedAt: z.string().optional(),
  source: z.object({ sessionId: z.string(), messageId: z.string(), partId: z.string() }),
});
const captureSchema = z.object({
  sourceSessionId: z.string(), sourceMessageIds: z.array(z.string()),
  calls: z.array(callSchema),
  unsupported: z.array(z.object({ callId: z.string(), tool: z.string(), reason: z.string() })),
  warnings: z.array(z.string()),
});

export function createCaptureTools(registry: FinanceToolRegistry, draftStore?: FlowDraftStore): FinanceTool[] {
  const sessionTool = defineFinanceTool({
    name: "finance.flow.capture_session",
    title: "Capture a session as a flow draft",
    description: "Capture completed tool calls from an OpenWork session, map supported calls to finance operations, and save a validated draft. Unsupported calls block capture.",
    category: "workflow",
    sideEffect: "artifact",
    exposure: "agent",
    inputSchema: z.object({
      sessionId: z.string().min(1),
      messages: z.array(z.object({ id: z.string(), parts: z.array(z.unknown()) })),
      id: z.string().min(1), name: z.string().min(1),
      inputSlots: z.array(z.object({ name: z.string().min(1), label: z.string().min(1), description: z.string().optional(), required: z.boolean().optional(), shape: z.array(z.string()).optional() })).default([]),
      bindings: z.array(z.object({ slot: z.string(), stepId: z.string(), path: z.string() })).optional(),
      outputs: flowDefinitionSchema.shape.outputs.optional(),
      save: z.boolean().optional(),
    }),
    outputSchema: z.object({ capture: z.unknown(), flow: flowDefinitionSchema.nullable(), errors: z.array(z.string()), hash: z.string().optional(), saved: z.boolean() }),
    async run(input) {
      const capture = await captureSessionTools({ sessionId: input.sessionId, messages: input.messages as never, tools: registry });
      const result = captureToFlow({ capture, id: input.id, name: input.name, inputSlots: input.inputSlots as FlowInputSlot[], bindings: input.bindings, outputs: input.outputs, tools: registry });
      if (result.errors.length || !result.flow) return { capture, flow: null, errors: result.errors, saved: false };
      const hash = await hashFlow(result.flow);
      if (input.save !== false) await draftStore?.save(result.flow);
      return { capture, flow: result.flow, errors: [], hash, saved: Boolean(draftStore) && input.save !== false };
    },
  });
  return [defineFinanceTool({
    name: "finance.flow.capture",
    title: "Capture a session as a flow draft",
    description: "Convert completed session tool calls into a validated flow draft. Unsupported calls block the capture; nothing is frozen.",
    category: "workflow",
    sideEffect: "artifact",
    exposure: "agent",
    inputSchema: z.object({
      capture: captureSchema,
      id: z.string().min(1), name: z.string().min(1),
      inputSlots: z.array(z.object({ name: z.string().min(1), label: z.string().min(1), description: z.string().optional(), required: z.boolean().optional(), shape: z.array(z.string()).optional() })).default([]),
      bindings: z.array(z.object({ slot: z.string(), stepId: z.string(), path: z.string() })).optional(),
      outputs: flowDefinitionSchema.shape.outputs.optional(),
      save: z.boolean().optional(),
    }),
    outputSchema: z.object({ flow: flowDefinitionSchema.nullable(), errors: z.array(z.string()), hash: z.string().optional(), saved: z.boolean() }),
    async run(input) {
      const result = captureToFlow({ capture: input.capture as never, id: input.id, name: input.name, inputSlots: input.inputSlots as FlowInputSlot[], bindings: input.bindings, outputs: input.outputs, tools: registry });
      if (result.errors.length || !result.flow) return { flow: null, errors: result.errors, saved: false };
      const hash = await hashFlow(result.flow);
      if (input.save !== false) await draftStore?.save(result.flow);
      return { flow: result.flow, errors: [], hash, saved: Boolean(draftStore) && input.save !== false };
    },
  }), sessionTool];
}
