import { z } from "zod";

/**
 * Local MIT contract for the optional models analytics relay.
 * Clean-room schema derived from the fields this app actually sends/reads.
 * No OpenWork EE code is copied.
 */
export const modelsAnalyticsSettingsSchema = z.object({
  enabled: z.boolean(),
  consentedAt: z.string(),
}).passthrough();

export const modelsAnalyticsEventTypeSchema = z.enum([
  "task.started",
  "task.completed",
  "task.failed",
  "task.cancelled",
  "tool.executed",
  "skill.loaded",
]);

export const modelsAnalyticsEventSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  sessionId: z.string(),
  taskId: z.string(),
  type: modelsAnalyticsEventTypeSchema,
  status: z.enum(["completed", "failed", "cancelled"]).optional(),
  durationMs: z.number().nonnegative().optional(),
  callId: z.string().optional(),
  tool: z.string().optional(),
  skill: z.string().optional(),
  skillVersion: z.string().optional(),
  mcp: z.string().optional(),
}).passthrough();

export type ModelsAnalyticsEvent = z.infer<typeof modelsAnalyticsEventSchema>;
