import { recipeSchema } from "./schema";
import { hashRecipe } from "./runner";
import type { JsonValue, Recipe, RecipeStep } from "./types";

export type RecordedCall = {
  id: string;
  tool: string;
  description?: string;
  input: Record<string, JsonValue>;
};

export type SlotBinding = {
  /** Input slot name, e.g. bankFile. */
  slot: string;
  /** Step whose input becomes a template reference. */
  stepId: string;
  /** Dot path inside that step's input. Empty string replaces the whole input. */
  path?: string;
};

export type RecordRecipeInput = {
  id: string;
  name: string;
  version?: number;
  createdAt?: string;
  inputSlots: Recipe["inputSlots"];
  calls: RecordedCall[];
  bindings?: SlotBinding[];
};

function setAtPath(input: Record<string, JsonValue>, path: string, value: JsonValue): void {
  if (!path) throw new Error("Cannot replace the whole step input from a binding.");
  const parts = path.split(".");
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

/** Turn a successful tool sequence into a versioned recipe, with explicit slot bindings. */
export function recordRecipe(input: RecordRecipeInput): Recipe {
  const slots = new Set(input.inputSlots.map((slot) => slot.name));
  for (const binding of input.bindings ?? []) {
    if (!slots.has(binding.slot)) throw new Error(`Binding uses unknown input slot: ${binding.slot}`);
    if (!input.calls.some((call) => call.id === binding.stepId)) throw new Error(`Binding uses unknown step: ${binding.stepId}`);
  }

  const steps: RecipeStep[] = input.calls.map((call) => {
    const step: RecipeStep = {
      id: call.id,
      tool: call.tool,
      ...(call.description ? { description: call.description } : {}),
      input: structuredClone(call.input),
    };
    for (const binding of (input.bindings ?? []).filter((entry) => entry.stepId === call.id)) {
      setAtPath(step.input, binding.path ?? "", `{{${binding.slot}}}`);
    }
    return step;
  });

  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name,
    version: input.version ?? 1,
    createdAt: input.createdAt ?? new Date().toISOString(),
    inputSlots: input.inputSlots,
    steps,
  };
}

export type RecipeValidation = {
  ok: boolean;
  errors: string[];
  warnings: string[];
};

/** Editor-time validation: schema, tool existence, read-only policy, and step references. */
export async function validateRecipe(
  recipe: Recipe,
  toolLookup?: (name: string) => { sideEffect: string } | undefined,
): Promise<RecipeValidation> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lookup = toolLookup ?? (await import("../tools")).financeTools.get.bind((await import("../tools")).financeTools);
  const parsed = recipeSchema.safeParse(recipe);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`), warnings };
  }

  const seen = new Set<string>();
  for (const step of recipe.steps) {
    if (seen.has(step.id)) errors.push(`Duplicate step id: ${step.id}`);
    seen.add(step.id);
    const tool = lookup(step.tool);
    if (!tool) errors.push(`Unknown tool: ${step.tool}`);
    else if (tool.sideEffect !== "read") errors.push(`${step.tool} is ${tool.sideEffect}; recipes are read-only until approval is wired.`);
  }

  for (let index = 0; index < recipe.steps.length; index += 1) {
    const step = recipe.steps[index]!;
    const text = JSON.stringify(step.input);
    for (const match of text.matchAll(/\{\{([^}]+)\}\}/g)) {
      const ref = match[1]!.trim();
      const head = ref.split(".")[0]!;
      if (head === "__shape") continue;
      if (recipe.inputSlots.some((slot) => slot.name === head)) continue;
      const depIndex = recipe.steps.findIndex((candidate) => candidate.id === head);
      if (depIndex === -1) errors.push(`${step.id} references unknown value: ${ref}`);
      else if (depIndex >= index) errors.push(`${step.id} references a step that runs later: ${ref}`);
    }
  }

  if (!recipe.inputSlots.length) warnings.push("Recipe has no input slots; it will replay the same data every time.");
  if (!recipe.steps.length) errors.push("Recipe has no steps.");
  if (recipe.frozenHash && recipe.frozenHash !== await hashRecipe(recipe)) {
    errors.push("Frozen hash does not match the current recipe body.");
  }
  return { ok: errors.length === 0, errors, warnings };
}
