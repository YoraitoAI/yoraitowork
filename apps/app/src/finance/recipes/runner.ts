import type {
  JsonValue,
  Recipe,
  RecipeCache,
  RecipeInputs,
  RecipeRunManifest,
  RecipeRunResult,
  RecipeStepReceipt,
} from "./types";

type ToolCaller = (name: string, input: unknown) => Promise<unknown>;

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]));
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(stable(value));
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashRecipe(recipe: Recipe): Promise<string> {
  const { frozenHash: _ignored, ...body } = recipe;
  return sha256(body);
}

function getPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (typeof current !== "object" || current === null) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function resolveString(template: string, inputs: RecipeInputs, steps: Map<string, unknown>): unknown {
  const exact = /^\{\{([^}]+)\}\}$/.exec(template);
  if (exact) {
    const ref = exact[1]!.trim();
    if (steps.has(ref)) return steps.get(ref);
    const [head, ...rest] = ref.split(".");
    if (head && head !== "__shape" && head in inputs) {
      if (rest.length === 0) return inputs[head];
      return getPath(inputs[head], rest.join("."));
    }
    if (head && steps.has(head)) return getPath(steps.get(head), rest.join("."));
    return undefined;
  }
  return template.replace(/\{\{([^}]+)\}\}/g, (_match, raw: string) => {
    const ref = raw.trim();
    const [head, ...rest] = ref.split(".");
    const fromInput = head && head in inputs ? (rest.length ? getPath(inputs[head], rest.join(".")) : inputs[head]) : undefined;
    const fromStep = head && steps.has(head) ? (rest.length ? getPath(steps.get(head), rest.join(".")) : steps.get(head)) : undefined;
    const value = fromInput ?? fromStep;
    return value === undefined || value === null ? "" : typeof value === "object" ? canonicalJson(value) : String(value);
  });
}

function resolveValue(value: JsonValue, inputs: RecipeInputs, steps: Map<string, unknown>): unknown {
  if (typeof value === "string") return resolveString(value, inputs, steps);
  if (Array.isArray(value)) return value.map((entry) => resolveValue(entry, inputs, steps));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolveValue(entry as JsonValue, inputs, steps)]));
  }
  return value;
}

function requiredInputs(recipe: Recipe, inputs: RecipeInputs): string[] {
  return recipe.inputSlots
    .filter((slot) => slot.required !== false)
    .filter((slot) => {
      const value = inputs[slot.name];
      return value === undefined || value === null || value === "";
    })
    .map((slot) => slot.name);
}

function shapeDrift(recipe: Recipe, inputs: RecipeInputs): { expected: string[]; actual: string[]; slot: string } | null {
  const shapes = inputs.__shape;
  if (!shapes || typeof shapes !== "object" || Array.isArray(shapes)) return null;
  for (const slot of recipe.inputSlots) {
    if (!slot.shape?.length) continue;
    const actual = (shapes as Record<string, string[]>)[slot.name];
    if (!actual) continue;
    const expected = [...slot.shape].sort();
    const normalized = [...actual].sort();
    if (canonicalJson(expected) !== canonicalJson(normalized)) {
      return { slot: slot.name, expected, actual: normalized };
    }
  }
  return null;
}

export async function runRecipe(
  recipe: Recipe,
  inputs: RecipeInputs,
  options: {
    cache?: RecipeCache;
    call?: ToolCaller;
    now?: () => Date;
    tools?: { get(name: string): { sideEffect: string } | undefined; call(name: string, input: unknown): Promise<unknown> };
  } = {},
): Promise<RecipeRunResult> {
  const now = options.now ?? (() => new Date());
  const registry = options.tools ?? (await import("../tools")).financeTools;
  const call = options.call ?? ((name, input) => registry.call(name, input));
  const startedAt = now().toISOString();
  const hash = await hashRecipe(recipe);

  if (recipe.frozenHash && recipe.frozenHash !== hash) {
    return {
      status: "paused",
      mode: null,
      output: null,
      steps: [],
      manifest: null,
      paused: {
        reason: "frozen_hash_mismatch",
        message: "The recipe changed after it was frozen. Review the new version before replaying.",
      },
    };
  }

  const missing = requiredInputs(recipe, inputs);
  if (missing.length) {
    return {
      status: "paused",
      mode: null,
      output: null,
      steps: [],
      manifest: null,
      paused: { reason: "missing_input", message: `Missing required input: ${missing.join(", ")}.` },
    };
  }

  const drift = shapeDrift(recipe, inputs);
  if (drift) {
    return {
      status: "paused",
      mode: null,
      output: null,
      steps: [],
      manifest: null,
      paused: {
        reason: "shape_drift",
        message: `Input shape changed for ${drift.slot}. Confirm the new mapping before replaying.`,
        expected: drift.expected,
        actual: drift.actual,
      },
    };
  }

  const inputShape = Object.fromEntries(recipe.inputSlots.map((slot) => {
    const actual = inputs.__shape;
    const shape = actual && typeof actual === "object" && !Array.isArray(actual)
      ? (actual as Record<string, string[]>)[slot.name] ?? slot.shape ?? []
      : slot.shape ?? [];
    return [slot.name, shape];
  }));

  const stepOutputs = new Map<string, unknown>();
  const receipts: RecipeStepReceipt[] = [];
  let cacheHits = 0;

  for (const step of recipe.steps) {
    const tool = registry.get(step.tool);
    if (!tool) {
      return {
        status: "failed",
        mode: "plan",
        output: null,
        steps: receipts,
        manifest: null,
        error: `Unknown finance tool: ${step.tool}`,
      };
    }
    if (tool.sideEffect !== "read") {
      return {
        status: "failed",
        mode: "plan",
        output: null,
        steps: receipts,
        manifest: null,
        error: `Recipe steps must be read-only until the approval rail lands: ${step.tool} is ${tool.sideEffect}.`,
      };
    }
    const resolvedInput = resolveValue(step.input as JsonValue, inputs, stepOutputs);
    const inputHash = await sha256({ recipeHash: hash, stepId: step.id, tool: step.tool, input: resolvedInput });
    const cacheKey = `recipe-step:v1:${inputHash}`;
    const cached = options.cache ? await options.cache.get(cacheKey) : undefined;
    if (cached) {
      cacheHits += 1;
      stepOutputs.set(step.id, cached.output);
      receipts.push({ ...cached, mode: "cached" });
      continue;
    }
    try {
      const output = await call(step.tool, resolvedInput);
      const receipt: RecipeStepReceipt = {
        stepId: step.id,
        tool: step.tool,
        mode: "executed",
        inputHash,
        outputHash: await sha256(output),
        output,
      };
      receipts.push(receipt);
      stepOutputs.set(step.id, output);
      if (options.cache) await options.cache.set(cacheKey, receipt);
    } catch (error) {
      return {
        status: "failed",
        mode: "plan",
        output: null,
        steps: receipts,
        manifest: null,
        error: error instanceof Error ? error.message : "Recipe step failed.",
      };
    }
  }

  const mode: "cached" | "plan" = cacheHits === recipe.steps.length ? "cached" : "plan";
  const output = receipts.at(-1)?.output ?? null;
  const manifest: RecipeRunManifest = {
    schemaVersion: 1,
    recipeId: recipe.id,
    recipeVersion: recipe.version,
    recipeHash: hash,
    mode,
    inputHash: await sha256(inputs),
    inputShape,
    steps: receipts.map((receipt) => ({
      stepId: receipt.stepId,
      tool: receipt.tool,
      mode: receipt.mode,
      inputHash: receipt.inputHash,
      outputHash: receipt.outputHash,
    })),
    startedAt,
    finishedAt: now().toISOString(),
    runHash: await sha256({
      recipeHash: hash,
      inputHash: await sha256(inputs),
      outputs: receipts.map((receipt) => receipt.outputHash),
    }),
  };

  return { status: "ok", mode, output, steps: receipts, manifest };
}

export async function freezeRecipe(recipe: Recipe): Promise<Recipe> {
  return { ...recipe, frozenHash: await hashRecipe(recipe) };
}
