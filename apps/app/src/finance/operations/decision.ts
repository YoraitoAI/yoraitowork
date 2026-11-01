import { z } from "zod";

import { decisionEntrySchema, decisionTableSchema } from "../decisions/schema";
import { decisionStoreFromEnv } from "../decisions/store";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const decisionStore = decisionStoreFromEnv();

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const tableSchema = z.object({
  headers: z.array(z.string()),
  rows: z.array(z.record(z.string(), cellSchema)),
});

function same(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  return String(left ?? "").trim().toLowerCase() === String(right ?? "").trim().toLowerCase();
}

export const decisionApplyTool = defineFinanceTool({
  name: "decision.apply",
  title: "Apply stored decisions",
  description: "Apply an ordered decision table to rows before asking a model or human. Decisions are explicit key/value rules with an optional result label.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    table: tableSchema,
    decisions: z.array(z.object({
      match: z.record(z.string(), cellSchema),
      result: z.record(z.string(), cellSchema).optional(),
      label: z.string().optional(),
    })).optional(),
    tableId: z.string().min(1).optional(),
    version: z.number().int().positive().optional(),
    labelColumn: z.string().optional(),
  }),
  outputSchema: z.object({
    table: tableSchema,
    matched: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
  }),
  async run(input) {
    const labelColumn = input.labelColumn ?? "_decision";
    const stored = input.tableId ? await decisionStore.get(input.tableId, input.version) : null;
    if (input.tableId && !stored) throw new Error(`Unknown decision table: ${input.tableId}`);
    const decisions = input.decisions ?? stored?.decisions ?? [];
    if (!decisions.length) throw new Error("A decision table or explicit decisions are required.");
    let matched = 0;
    const rows = input.table.rows.map((row) => {
      const decision = decisions.find((candidate) => Object.entries(candidate.match).every(([key, value]) => same(row[key], value)));
      if (!decision) return { ...row, [labelColumn]: null };
      matched += 1;
      return { ...row, ...(decision.result ?? {}), [labelColumn]: decision.label ?? "matched" };
    });
    return {
      table: { headers: [...new Set([...input.table.headers, ...(decisions[0]?.result ? Object.keys(decisions[0].result) : []), labelColumn])], rows },
      matched,
      unmatched: rows.length - matched,
    };
  },
});

export const decisionSaveTool = defineFinanceTool({
  name: "decision.save",
  title: "Save a decision table",
  description: "Save a versioned decision table. Decisions are applied before model or human judgment.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({ table: decisionTableSchema }),
  outputSchema: decisionTableSchema,
  async run(input) { return decisionStore.save(input.table); },
});

export const decisionGetTool = defineFinanceTool({
  name: "decision.get",
  title: "Get a decision table",
  description: "Read the latest or a specific version of a decision table.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ id: z.string().min(1), version: z.number().int().positive().optional() }),
  outputSchema: decisionTableSchema.nullable(),
  async run(input) { return decisionStore.get(input.id, input.version); },
});

export const decisionListTool = defineFinanceTool({
  name: "decision.list",
  title: "List decision tables",
  description: "List the latest version of every stored decision table.",
  category: "data",
  sideEffect: "read",
  exposure: "flow",
  inputSchema: z.object({}),
  outputSchema: z.array(decisionTableSchema),
  async run() { return decisionStore.list(); },
});

export const decisionRecordTool = defineFinanceTool({
  name: "decision.record",
  exposure: "flow",
  title: "Record a decision",
  description: "Append a decision to a table as a new version, with the recorded actor and timestamp.",
  category: "data",
  sideEffect: "artifact",
  inputSchema: z.object({
    id: z.string().min(1),
    decision: decisionEntrySchema,
    actor: z.string().min(1),
    name: z.string().optional(),
  }),
  outputSchema: decisionTableSchema,
  async run(input) {
    const latest = await decisionStore.get(input.id);
    const at = new Date().toISOString();
    const table = {
      schemaVersion: 1 as const,
      id: input.id,
      name: input.name ?? latest?.name ?? input.id,
      version: (latest?.version ?? 0) + 1,
      createdAt: latest?.createdAt ?? at,
      decisions: [...(latest?.decisions ?? []), { ...input.decision, approvedBy: input.actor, recordedAt: at }],
    };
    return decisionStore.save(table);
  },
});


export const decisionOperations: FinanceTool[] = [decisionApplyTool, decisionSaveTool, decisionGetTool, decisionListTool, decisionRecordTool];
