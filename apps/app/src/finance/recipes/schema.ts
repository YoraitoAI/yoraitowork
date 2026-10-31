import { z } from "zod";

import type { JsonValue } from "./types";

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const recipeInputSlotSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  required: z.boolean().optional(),
  shape: z.array(z.string()).optional(),
});

export const recipeStepSchema = z.object({
  id: z.string().min(1),
  tool: z.string().regex(/^finance\.[a-z0-9_.]+$/),
  description: z.string().optional(),
  input: z.record(z.string(), jsonValueSchema),
});

export const recipeSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.number().int().positive(),
  createdAt: z.string(),
  inputSlots: z.array(recipeInputSlotSchema),
  steps: z.array(recipeStepSchema).min(1),
  frozenHash: z.string().optional(),
});

export const recipeInputsSchema = z.record(
  z.string(),
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.string()),
    z.record(z.string(), z.array(z.string())),
  ]),
);

export const recipeRunResultSchema = z.object({
  status: z.enum(["ok", "paused", "failed"]),
  mode: z.enum(["cached", "plan"]).nullable(),
  output: z.unknown(),
  steps: z.array(z.object({
    stepId: z.string(),
    tool: z.string(),
    mode: z.enum(["cached", "executed"]),
    inputHash: z.string(),
    outputHash: z.string(),
    output: z.unknown(),
  })),
  manifest: z.unknown().nullable(),
  paused: z.object({
    reason: z.enum(["shape_drift", "frozen_hash_mismatch", "missing_input"]),
    message: z.string(),
    expected: z.array(z.string()).optional(),
    actual: z.array(z.string()).optional(),
  }).optional(),
  error: z.string().optional(),
});
