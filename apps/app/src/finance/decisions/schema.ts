import { z } from "zod";

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const decisionEntrySchema = z.object({
  match: z.record(z.string(), cellSchema),
  result: z.record(z.string(), cellSchema).optional(),
  label: z.string().optional(),
  approvedBy: z.string().optional(),
  recordedAt: z.string().optional(),
});

export const decisionTableSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.number().int().positive(),
  createdAt: z.string(),
  decisions: z.array(decisionEntrySchema),
});

export type DecisionEntry = z.infer<typeof decisionEntrySchema>;
export type DecisionTable = z.infer<typeof decisionTableSchema>;
