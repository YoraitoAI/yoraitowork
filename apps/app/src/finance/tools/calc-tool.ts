import { z } from "zod";

import { buildCalculationReceipt } from "../calc/receipt";
import { calculationReceiptSchema, workbookModelSchema } from "./schemas";
import { defineFinanceTool } from "./registry";

const inputSchema = z.object({
  workbook: workbookModelSchema,
  sheet: z.string(),
  cell: z.string(),
  engine: z.enum(["builtin", "libreoffice", "local-office", "graph"]).optional(),
  tolerance: z.number().nonnegative().optional(),
  createdAt: z.string().optional(),
});

export const calculationReceiptTool = defineFinanceTool({
  name: "finance.calculation.receipt",
  title: "Build a calculation receipt",
  description:
    "Recompute a formula cell from its workbook and return source cells, cached value, recalculated value, status, engine, and hash. Never edits the workbook.",
  category: "calculation",
  sideEffect: "read",
  inputSchema,
  outputSchema: calculationReceiptSchema,
  async run(input) {
    return buildCalculationReceipt(input.workbook, input.sheet, input.cell, {
      engine: input.engine,
      tolerance: input.tolerance,
      createdAt: input.createdAt,
    });
  },
});
