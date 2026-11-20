import { z } from "zod";
import { patchXlsxCells } from "@openwork/workbook";
import { sha256 } from "../hash";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const cellValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const target = z.object({
  sheet: z.string().min(1),
  cell: z.string().regex(/^\$?[A-Za-z]{1,3}\$?\d{1,7}$/),
  value: cellValue.optional(),
  formula: z.string().optional(),
  source: z.string().optional(),
});

export const workbookTemplateTool = defineFinanceTool({
  name: "workbook.template",
  title: "Write values into an XLSX template",
  description: "Open an existing .xlsx template, write named cells or formulas while preserving styles and other sheets, and return a cell-level evidence list.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    templatePath: z.string().min(1),
    path: z.string().min(1),
    cells: z.array(target).min(1),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    cells: z.array(z.object({ sheet: z.string(), cell: z.string(), value: z.union([z.string(), z.number(), z.boolean(), z.null()]), formula: z.string().optional(), source: z.string().optional(), valueHash: z.string(), style: z.number().optional() })),
  }),
  async run(input) {
    const { readFile, mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const template = new Uint8Array(await readFile(input.templatePath));
    const { bytes: encoded } = await patchXlsxCells(template, input.cells.map((cell) => ({ sheet: cell.sheet, cell: cell.cell, ...(cell.formula ? { formula: cell.formula } : { value: cell.value ?? null }) })));
    await mkdir(dirname(input.path), { recursive: true });
    await writeFile(input.path, encoded);
    const cells = await Promise.all(input.cells.map(async (cell) => ({
      sheet: cell.sheet, cell: cell.cell.replace(/\$/g, ""), value: cell.formula ? null : (cell.value ?? null),
      ...(cell.formula ? { formula: cell.formula.replace(/^=/, "") } : {}),
      ...(cell.source ? { source: cell.source } : {}),
      valueHash: await sha256({ sheet: cell.sheet, cell: cell.cell.replace(/\$/g, ""), value: cell.value ?? null, formula: cell.formula ?? null }),
    })));
    return { path: input.path, sha256: await sha256(Array.from(encoded)), bytes: encoded.byteLength, cells };
  },
});

export const workbookTemplateOperations: FinanceTool[] = [workbookTemplateTool];
