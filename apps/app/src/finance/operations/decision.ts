import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";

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
    })).min(1),
    labelColumn: z.string().optional(),
  }),
  outputSchema: z.object({
    table: tableSchema,
    matched: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
  }),
  async run(input) {
    const labelColumn = input.labelColumn ?? "_decision";
    let matched = 0;
    const rows = input.table.rows.map((row) => {
      const decision = input.decisions.find((candidate) => Object.entries(candidate.match).every(([key, value]) => same(row[key], value)));
      if (!decision) return { ...row, [labelColumn]: null };
      matched += 1;
      return { ...row, ...(decision.result ?? {}), [labelColumn]: decision.label ?? "matched" };
    });
    return {
      table: { headers: [...new Set([...input.table.headers, ...(input.decisions[0]?.result ? Object.keys(input.decisions[0].result) : []), labelColumn])], rows },
      matched,
      unmatched: rows.length - matched,
    };
  },
});

export const decisionOperations: FinanceTool[] = [decisionApplyTool];
