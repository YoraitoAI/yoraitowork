import type { FlowDefinition, FlowStep } from "./schema";

export function patchStepInput(flow: FlowDefinition, stepId: string, patch: Record<string, unknown>): FlowDefinition {
  let found = false;
  const steps = flow.steps.map((step) => {
    if (step.id !== stepId) return step;
    found = true;
    return { ...step, input: { ...step.input, ...patch } } as FlowStep;
  });
  if (!found) throw new Error(`Unknown flow step: ${stepId}`);
  return { ...flow, steps };
}

export function setMapping(flow: FlowDefinition, stepId: string, source: string, semantic: string): FlowDefinition {
  const step = flow.steps.find((entry) => entry.id === stepId);
  if (!step) throw new Error(`Unknown flow step: ${stepId}`);
  const mapping = typeof step.input.mapping === "object" && step.input.mapping !== null && !Array.isArray(step.input.mapping)
    ? step.input.mapping as Record<string, unknown>
    : {};
  return patchStepInput(flow, stepId, { mapping: { ...mapping, [source]: semantic } });
}

export function removeMapping(flow: FlowDefinition, stepId: string, source: string): FlowDefinition {
  const step = flow.steps.find((entry) => entry.id === stepId);
  if (!step) throw new Error(`Unknown flow step: ${stepId}`);
  const mapping = typeof step.input.mapping === "object" && step.input.mapping !== null && !Array.isArray(step.input.mapping)
    ? { ...(step.input.mapping as Record<string, unknown>) }
    : {};
  delete mapping[source];
  return patchStepInput(flow, stepId, { mapping });
}
