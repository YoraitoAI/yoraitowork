import { z } from "zod";

import { writeXlsxWorkbook, type XlsxCellInput } from "@openwork/workbook";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

// Text is always written as text, even when it starts with "=". A formula has to be asked for as { formula }, and
// formulas that reach outside the workbook (DDE, WEBSERVICE, other workbooks) are refused by the writer.
const formulaCellSchema = z.object({
  formula: z.string().min(1),
  value: z.union([z.number(), z.string(), z.boolean()]).optional(),
}).strict();
const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null(), formulaCellSchema]);

async function writeBytes(path: string, bytes: Uint8Array): Promise<{ sha256: string; bytes: number }> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  const { createHash } = await import("node:crypto");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.byteLength,
  };
}

export const workbookWriteTool = defineFinanceTool({
  name: "workbook.write",
  title: "Write an XLSX workbook",
  description: "Write typed values, optional formulas, and multiple sheets to a local .xlsx artifact. A formula cell is { formula: \"SUM(B2:B9)\" } (no leading =), with an optional cached value that previews show until Excel recalculates; plain text is never treated as a formula. Returns the content hash.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    path: z.string().min(1),
    sheets: z.array(z.object({
      name: z.string().optional(),
      header: z.boolean().optional(),
      rows: z.array(z.array(cellSchema)),
    })).min(1),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    sheets: z.array(z.object({ name: z.string(), rows: z.number().int().nonnegative(), columns: z.number().int().nonnegative() })),
  }),
  async run(input) {
    const workbook = await writeXlsxWorkbook(input.sheets.map((sheet) => ({
      ...(sheet.name ? { name: sheet.name } : {}),
      ...(sheet.header === undefined ? {} : { header: sheet.header }),
      rows: sheet.rows.map((row) => row as XlsxCellInput[]),
    })));
    const written = await writeBytes(input.path, workbook.bytes);
    return { path: input.path, ...written, sheets: workbook.sheets };
  },
});

export const artifactWriteTool = defineFinanceTool({
  name: "artifact.write",
  title: "Write an artifact",
  description: "Write a local text or base64 artifact and return its content hash and size.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    path: z.string().min(1),
    content: z.string(),
    encoding: z.enum(["utf8", "base64"]).optional(),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
  }),
  async run(input) {
    const bytes = input.encoding === "base64"
      ? Uint8Array.from(Buffer.from(input.content, "base64"))
      : new TextEncoder().encode(input.content);
    return { path: input.path, ...(await writeBytes(input.path, bytes)) };
  },
});

export const checkEqualsTool = defineFinanceTool({
  name: "check.equals",
  title: "Assert numeric equality",
  description: "Deterministic gate. Fails the flow when actual and expected differ beyond tolerance.",
  category: "workflow",
  sideEffect: "read",
  inputSchema: z.object({
    label: z.string().min(1),
    actual: z.number(),
    expected: z.number(),
    tolerance: z.number().nonnegative().optional(),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    label: z.string(),
    actual: z.number(),
    expected: z.number(),
    tolerance: z.number(),
    difference: z.number(),
  }),
  async run(input) {
    const tolerance = input.tolerance ?? 0.005;
    const difference = input.actual - input.expected;
    const ok = Math.abs(difference) <= tolerance;
    if (!ok) throw new Error(`${input.label}: expected ${input.expected}, got ${input.actual} (difference ${difference}).`);
    return { ok, label: input.label, actual: input.actual, expected: input.expected, tolerance, difference };
  },
});

export const artifactOperations: FinanceTool[] = [workbookWriteTool, artifactWriteTool, checkEqualsTool];
