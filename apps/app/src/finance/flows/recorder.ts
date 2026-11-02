import type { JsonValue, FlowDefinition, FlowInputSlot, FlowStep } from "./schema";

export type FlowRecordedCall = {
  id: string;
  op: string;
  description?: string;
  needs?: string[];
  approval?: { action: string; summary: string };
  input: Record<string, JsonValue>;
};

export type FlowSlotBinding = {
  slot: string;
  stepId: string;
  path: string;
};

export type RecordFlowInput = {
  id: string;
  name: string;
  version?: number;
  createdAt?: string;
  pack?: string;
  inputSlots: FlowInputSlot[];
  calls: FlowRecordedCall[];
  bindings?: FlowSlotBinding[];
  outputs?: FlowDefinition["outputs"];
  capture?: FlowDefinition["capture"];
};

function setAtPath(input: Record<string, JsonValue>, path: string, value: JsonValue): void {
  const parts = path.split(".").filter(Boolean);
  if (!parts.length) throw new Error("A binding path is required.");
  let current: Record<string, JsonValue> = input;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (typeof next !== "object" || next === null || Array.isArray(next)) {
      throw new Error(`Binding path does not exist: ${path}`);
    }
    current = next as Record<string, JsonValue>;
  }
  const leaf = parts.at(-1)!;
  if (!(leaf in current)) throw new Error(`Binding path does not exist: ${path}`);
  current[leaf] = value;
}

/**
 * Turn an observed successful operation sequence into a draft flow. The
 * result is not frozen and is never executed automatically. Explicit slot
 * bindings replace captured values with `{{inputs.<slot>}}`.
 */
export function recordFlow(input: RecordFlowInput): FlowDefinition {
  const slots = new Set(input.inputSlots.map((slot) => slot.name));
  const calls = new Set(input.calls.map((call) => call.id));
  for (const binding of input.bindings ?? []) {
    if (!slots.has(binding.slot)) throw new Error(`Binding uses unknown input slot: ${binding.slot}`);
    if (!calls.has(binding.stepId)) throw new Error(`Binding uses unknown step: ${binding.stepId}`);
  }

  const steps: FlowStep[] = input.calls.map((call) => {
    const step: FlowStep = {
      id: call.id,
      op: call.op,
      ...(call.description ? { description: call.description } : {}),
      ...(call.needs?.length ? { needs: call.needs } : {}),
      ...(call.approval ? { approval: call.approval } : {}),
      input: structuredClone(call.input),
    };
    for (const binding of (input.bindings ?? []).filter((entry) => entry.stepId === call.id)) {
      setAtPath(step.input, binding.path, `{{inputs.${binding.slot}}}`);
    }
    return step;
  });

  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name,
    version: input.version ?? 1,
    createdAt: input.createdAt ?? new Date().toISOString(),
    ...(input.pack ? { pack: input.pack } : {}),
    inputSlots: input.inputSlots,
    steps,
    ...(input.outputs ? { outputs: input.outputs } : {}),
    ...(input.capture ? { capture: input.capture } : {}),
  };
}
