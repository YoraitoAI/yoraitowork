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
  const needsComputerSession = input.capture.calls.some((call) => call.operation === "computer.program");
  const inputSlots = needsComputerSession && !input.inputSlots.some((slot) => slot.name === "computerSessionId")
    ? [...input.inputSlots, { name: "computerSessionId", label: "Computer session", required: true }]
    : input.inputSlots;
  const calls = input.capture.calls.map((call, index) => ({
    id: `step_${index + 1}`,
    op: call.operation!,
    ...(index > 0 ? { needs: [`step_${index}`] } : {}),
    ...(call.operation === "shell.run" ? { approval: { action: "shell.run", summary: "Run captured shell command" } } : {}),
    ...(call.operation === "human.step" ? { approval: { action: "human.step", summary: "Complete the human handoff" } } : {}),
    ...(call.operation === "computer.program" ? { approval: { action: "computer.program", summary: "Run captured computer program" } } : {}),
    ...(call.operation === "browser.actions" && Array.isArray((call.input as { actions?: unknown[] }).actions) && (call.input as { actions: Array<{ kind?: string }> }).actions.some((action) => action.kind === "attach") ? { approval: { action: "browser.attach", summary: "Upload captured files to the browser" } } : {}),
    input: call.input as Record<string, never>,
  }));
  const flow = recordFlow({
    id: input.id, name: input.name, inputSlots, calls,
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
