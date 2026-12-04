import { z } from "zod";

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

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const flowInputSlotSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  required: z.boolean().optional(),
  shape: z.array(z.string()).optional(),
  /**
   * What the person is asked for: a file, a folder, a date, a month (YYYY-MM), one of `options`, text, or a
   * connection. "output" is the folder the flow saves its results in: the person does not have to give it; left
   * empty, each run gets a new folder under the results folder (see resultsFolderFor in runner.ts).
   */
  kind: z.enum(["text", "file", "folder", "connection", "date", "select", "month", "output"]).optional(),
  options: z.array(z.string()).optional(),
});

export const flowStepSchema = z.object({
  id: z.string().min(1),
  op: z.string().min(1),
  description: z.string().optional(),
  needs: z.array(z.string()).optional(),
  input: z.record(z.string(), jsonValueSchema).default({}),
  approval: z.object({
    action: z.string().min(1),
    summary: z.string().min(1),
  }).optional(),
});

/** The only guardrails a flow may be explicitly excused from. Approvals, step inputs, contracts, table names on load and headerRow are never overridable. */
export const flowExceptionRuleSchema = z.enum(["snapshot_literal", "period_in_table_name", "period_in_sql"]);

export const flowExceptionSchema = z.object({
  rule: flowExceptionRuleSchema,
  stepId: z.string().min(1),
  reason: z.string().min(10),
  approvedBy: z.string().min(1),
});

export const flowDefinitionSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.number().int().positive(),
  createdAt: z.string(),
  pack: z.string().optional(),
  inputSlots: z.array(flowInputSlotSchema),
  steps: z.array(flowStepSchema).min(1),
  outputs: z.array(z.object({
    name: z.string().min(1),
    from: z.string().min(1),
  })).optional(),
  frozenHash: z.string().optional(),
  exceptions: z.array(flowExceptionSchema).optional(),
  capture: z.object({
    sessionId: z.string(), messageIds: z.array(z.string()),
    calls: z.array(z.object({ callId: z.string(), tool: z.string(), inputHash: z.string(), outputHash: z.string().optional() })),
  }).optional(),
});

export const flowInputsSchema = z.record(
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

export const flowStepReceiptSchema = z.object({
  stepId: z.string(),
  op: z.string(),
  mode: z.enum(["executed", "cached"]),
  inputHash: z.string(),
  outputHash: z.string(),
  output: z.unknown(),
  startedAt: z.string(),
  finishedAt: z.string(),
});

export const flowRunManifestSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string(),
  flowId: z.string(),
  flowVersion: z.number(),
  flowHash: z.string(),
  inputHash: z.string(),
  inputShape: z.record(z.string(), z.array(z.string())),
  steps: z.array(flowStepReceiptSchema),
  outputs: z.record(z.string(), z.unknown()),
  capture: z.object({ sessionId: z.string(), messageIds: z.array(z.string()), calls: z.array(z.object({ callId: z.string(), tool: z.string(), inputHash: z.string(), outputHash: z.string().optional() })) }).optional(),
  cellEvidence: z.array(z.object({
    stepId: z.string(), op: z.string(), sheet: z.string(), cell: z.string(),
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    formula: z.string().optional(), source: z.string().optional(), valueHash: z.string(),
    inputHash: z.string(), outputHash: z.string(),
  })).optional(),
  dataEvidence: z.array(z.object({
    stepId: z.string(), op: z.string(), snapshotId: z.string(), queryHash: z.string(), manifestHash: z.string(),
    columns: z.array(z.string()),
    parquetFiles: z.array(z.object({ table: z.string(), file: z.string(), sha256: z.string(), rows: z.number() })),
    rowLineage: z.object({
      method: z.enum(["row_number", "table_scan"]), granularity: z.enum(["row", "table"]),
      sourceTables: z.array(z.object({ table: z.string(), parquetFile: z.string(), parquetHash: z.string(), rows: z.number() })),
      sourceRowCount: z.number().int().nonnegative(), truncated: z.boolean(),
    }),
    columnLineage: z.array(z.object({ result: z.string(), sources: z.array(z.object({ table: z.string(), column: z.string() })) })),
    inputHash: z.string(), outputHash: z.string(),
  })).optional(),
  /** The ledger when the run ended: event count and the hash of its last event. */
  ledger: z.object({ events: z.number().int().positive(), head: z.string() }).optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  runHash: z.string(),
  status: z.enum(["ok", "failed"]).optional(),
  error: z.string().optional(),
});

export const flowRunResultSchema = z.object({
  status: z.enum(["ok", "paused", "failed"]),
  manifest: flowRunManifestSchema.nullable(),
  paused: z.object({
    reason: z.enum(["shape_drift", "frozen_hash_mismatch", "missing_input", "approval_required"]),
    message: z.string(),
    stepId: z.string().optional(),
    runId: z.string().optional(),
    approvalId: z.string().optional(),
    expected: z.array(z.string()).optional(),
    actual: z.array(z.string()).optional(),
  }).optional(),
  error: z.string().optional(),
});

export type FlowInputSlot = z.infer<typeof flowInputSlotSchema>;
export type FlowStep = z.infer<typeof flowStepSchema>;
export type FlowException = z.infer<typeof flowExceptionSchema>;
export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;
export type FlowInputs = z.infer<typeof flowInputsSchema>;
export type FlowStepReceipt = z.infer<typeof flowStepReceiptSchema>;
export type FlowRunManifest = z.infer<typeof flowRunManifestSchema>;
export type FlowRunResult = z.infer<typeof flowRunResultSchema>;


export const flowApprovalSchema = z.object({
  id: z.string(),
  runId: z.string(),
  stepId: z.string(),
  action: z.string(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
  payloadHash: z.string(),
  /** The flow this approval was asked for: its id, version and hash. Approvals made before this was recorded do not have it. */
  flow: z.object({ id: z.string(), version: z.number().int(), hash: z.string() }).optional(),
  status: z.enum(["pending", "approved", "rejected"]),
  proposedBy: z.string(),
  proposedAt: z.string(),
  approvedBy: z.string().optional(),
  approvedById: z.string().optional(),
  approvedRole: z.string().optional(),
  approvedAt: z.string().optional(),
  decisionHash: z.string().optional(),
  decisionSignature: z.string().optional(),
});

export const flowRunStateSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string(),
  flow: flowDefinitionSchema,
  inputs: flowInputsSchema,
  flowHash: z.string(),
  inputHash: z.string(),
  inputShape: z.record(z.string(), z.array(z.string())),
  startedAt: z.string(),
  order: z.array(z.string()).optional(),
  nextIndex: z.number().int().nonnegative(),
  steps: z.record(z.string(), z.unknown()),
  receipts: z.array(flowStepReceiptSchema),
  pending: z.object({
    stepId: z.string(),
    approvalId: z.string(),
    payloadHash: z.string(),
  }).optional(),
});

export type FlowApproval = z.infer<typeof flowApprovalSchema>;
export type FlowRunState = z.infer<typeof flowRunStateSchema>;
