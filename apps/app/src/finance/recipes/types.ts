export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type RecipeInputSlot = {
  name: string;
  label: string;
  description?: string;
  required?: boolean;
  /** Expected headers/shape for drift detection, e.g. bank statement columns. */
  shape?: string[];
};

export type RecipeStep = {
  id: string;
  tool: string;
  description?: string;
  input: Record<string, JsonValue>;
};

export type Recipe = {
  schemaVersion: 1;
  id: string;
  name: string;
  version: number;
  createdAt: string;
  inputSlots: RecipeInputSlot[];
  steps: RecipeStep[];
  /** Frozen content hash; a mismatch must pause, never silently run. */
  frozenHash?: string;
};

export type RecipeInputs = Record<string, string | number | boolean | null | string[] | Record<string, string[]>>;

export type ReplayMode = "cached" | "plan";

export type RecipeStepReceipt = {
  stepId: string;
  tool: string;
  mode: "cached" | "executed";
  inputHash: string;
  outputHash: string;
  output: unknown;
};

export type RecipeRunManifest = {
  schemaVersion: 1;
  recipeId: string;
  recipeVersion: number;
  recipeHash: string;
  mode: ReplayMode;
  inputHash: string;
  inputShape: Record<string, string[]>;
  steps: Array<Pick<RecipeStepReceipt, "stepId" | "tool" | "mode" | "inputHash" | "outputHash">>;
  startedAt: string;
  finishedAt: string;
  runHash: string;
};

export type RecipeRunResult = {
  status: "ok" | "paused" | "failed";
  mode: ReplayMode | null;
  output: unknown;
  steps: RecipeStepReceipt[];
  manifest: RecipeRunManifest | null;
  paused?: {
    reason: "shape_drift" | "frozen_hash_mismatch" | "missing_input";
    message: string;
    expected?: string[];
    actual?: string[];
  };
  error?: string;
};

export type RecipeCache = {
  get(key: string): Promise<RecipeStepReceipt | undefined> | RecipeStepReceipt | undefined;
  set(key: string, receipt: RecipeStepReceipt): Promise<void> | void;
};

export interface RecipeStore {
  save(recipe: Recipe): Promise<Recipe>;
  get(id: string, version?: number): Promise<Recipe | null>;
  list(): Promise<Recipe[]>;
}

export class MemoryRecipeCache implements RecipeCache {
  private readonly entries = new Map<string, RecipeStepReceipt>();

  get(key: string): RecipeStepReceipt | undefined {
    const value = this.entries.get(key);
    return value ? structuredClone(value) : undefined;
  }

  set(key: string, receipt: RecipeStepReceipt): void {
    this.entries.set(key, structuredClone(receipt));
  }

  get size(): number {
    return this.entries.size;
  }
}
