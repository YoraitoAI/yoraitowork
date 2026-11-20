import { z } from "zod";

export const bankRecSettingsSchema = z.object({
  dateFormat: z.enum(["auto", "DMY", "MDY"]),
  decimalSeparator: z.enum([".", ","]).optional(),
  dateWindowDays: z.number().int().min(0).max(31),
  amountTolerance: z.number().nonnegative(),
  mismatchPercent: z.number().min(0).max(1),
  minScore: z.number().min(0).max(1),
});

export const bankRecTxnSchema = z.object({
  id: z.string(),
  date: z.string(),
  description: z.string(),
  amount: z.number(),
  reference: z.string(),
  account: z.string(),
  raw: z.array(z.string()),
});

export const columnMappingSchema = z.object({
  date: z.number().int(),
  description: z.number().int(),
  amount: z.number().int().nullable(),
  debit: z.number().int().nullable(),
  credit: z.number().int().nullable(),
  reference: z.number().int().nullable(),
  account: z.number().int().nullable(),
});

export const parsedStatementSchema = z.object({
  kind: z.enum(["bank", "ledger"]),
  rows: z.array(bankRecTxnSchema),
  mapping: columnMappingSchema,
  warnings: z.array(z.string()),
});

export const matchCandidateSchema = z.object({
  bankId: z.string(),
  ledgerId: z.string(),
  score: z.number(),
  amountDelta: z.number(),
  dateDelta: z.number(),
  descriptionScore: z.number(),
  reasons: z.array(z.string()),
});

export const bankRecMatchSchema = z.object({
  id: z.string(),
  bank: bankRecTxnSchema,
  ledger: bankRecTxnSchema,
  score: z.number(),
  rule: z.string(),
  amountDelta: z.number(),
  dateDelta: z.number(),
  descriptionScore: z.number(),
  reasons: z.array(z.string()),
  hash: z.string(),
});

export const bankRecExceptionSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "unmatched_bank",
    "unmatched_ledger",
    "duplicate_bank",
    "timing_difference",
    "amount_mismatch",
    "ambiguous",
  ]),
  message: z.string(),
  bank: bankRecTxnSchema.optional(),
  ledger: bankRecTxnSchema.optional(),
  candidates: z.array(matchCandidateSchema),
});

export const bankRecStatsSchema = z.object({
  bankCount: z.number(),
  ledgerCount: z.number(),
  matched: z.number(),
  autoMatchRate: z.number(),
  exceptionCount: z.number(),
  duplicateCount: z.number(),
  timingCount: z.number(),
  amountMismatchCount: z.number(),
  ambiguousCount: z.number(),
});

export const bankRecRunSchema = z.object({
  id: z.string(),
  matches: z.array(bankRecMatchSchema),
  exceptions: z.array(bankRecExceptionSchema),
  stats: bankRecStatsSchema,
  settings: bankRecSettingsSchema,
  createdAt: z.string(),
  hash: z.string(),
});

export const workbookCellSchema = z.object({
  ref: z.string(),
  value: z.union([z.number(), z.string(), z.null()]).optional(),
  formula: z.string().optional(),
});

export const workbookSheetSchema = z.object({
  name: z.string(),
  cells: z.record(z.string(), workbookCellSchema),
});

export const workbookModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  sheets: z.array(workbookSheetSchema),
});

export const calculationReceiptSchema = z.object({
  id: z.string(),
  workbookId: z.string(),
  sheet: z.string(),
  cell: z.string(),
  formula: z.string(),
  sourceCells: z.array(z.string()),
  cachedValue: z.number().nullable(),
  recalculatedValue: z.number(),
  difference: z.number().nullable(),
  tolerance: z.number(),
  status: z.enum(["match", "mismatch", "missing"]),
  engine: z.enum(["builtin", "libreoffice", "local-office", "graph"]),
  createdAt: z.string(),
  hash: z.string(),
});

export const localModelConfigSchema = z.object({
  baseUrl: z.string().min(1),
  model: z.string().min(1),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
  thinking: z.enum(["auto", "off", "on"]).optional(),
  extraBody: z.record(z.string(), z.unknown()).optional(),
});

export const localModelMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string(),
});

export const localModelProbeSchema = z.object({
  ok: z.boolean(),
  models: z.array(z.string()).optional(),
  model: z.string().optional(),
  code: z.string().optional(),
  message: z.string().optional(),
});

export const localModelReplySchema = z.object({
  content: z.string(),
  model: z.string(),
});

export const quickBooksConnectionSchema = z.object({
  realmId: z.string().min(1),
  sandbox: z.boolean().optional(),
  apiBaseUrl: z.string().url().optional(),
  oauthBaseUrl: z.string().url().optional(),
  timeoutMs: z.number().int().positive().max(60_000).optional(),
  envPrefix: z.string().regex(/^[A-Z0-9_]+$/).optional(),
});

export const quickBooksResultSchema = z.object({
  data: z.unknown(),
});
