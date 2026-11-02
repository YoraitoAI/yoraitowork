import { recordFlow } from "../flows/recorder";
import type { FlowDefinition, FlowInputSlot } from "../flows/schema";
import { validateFlowDefinition } from "../flows/runner";
import type { RegistryLike } from "./registry";
import type { CaptureDraft } from "./types";

export function captureToFlow(input: {
  capture: CaptureDraft;
  id: string;
  name: string;
  inputSlots: FlowInputSlot[];
  bindings?: Array<{ slot: string; stepId: string; path: string }>;
  outputs?: FlowDefinition["outputs"];
  tools: RegistryLike;
}): { flow: FlowDefinition | null; errors: string[] } {
  if (input.capture.unsupported.length) {
    return { flow: null, errors: input.capture.unsupported.map((entry) => `${entry.tool}: ${entry.reason}`) };
  }
  if (!input.capture.calls.length) return { flow: null, errors: ["The session has no completed replayable tool calls."] };
  const calls = input.capture.calls.map((call, index) => ({
    id: `step_${index + 1}`,
    op: call.operation!,
    ...(index > 0 ? { needs: [`step_${index}`] } : {}),
    ...(call.operation === "shell.run" ? { approval: { action: "shell.run", summary: "Run captured shell command" } } : {}),
    input: call.input as Record<string, never>,
  }));
  const flow = recordFlow({
    id: input.id, name: input.name, inputSlots: input.inputSlots, calls,
    ...(input.bindings ? { bindings: input.bindings } : {}),
    ...(input.outputs ? { outputs: input.outputs } : {}),
    capture: {
      sessionId: input.capture.sourceSessionId,
      messageIds: input.capture.sourceMessageIds,
      calls: input.capture.calls.map((call) => ({ callId: call.callId, tool: call.tool, inputHash: call.inputHash, ...(call.outputHash ? { outputHash: call.outputHash } : {}) })),
    },
  });
  const errors = validateFlowDefinition(flow, input.tools as Parameters<typeof validateFlowDefinition>[1]);
  return { flow, errors };
}
