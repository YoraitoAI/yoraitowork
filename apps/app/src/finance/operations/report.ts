import { z } from "zod";
import { buildZip, utf8Bytes } from "@openwork/workbook";
import { sha256 } from "../hash";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const itemSchema = z.object({
  name: z.string().min(1).max(200),
  path: z.string().min(1).optional(),
  content: z.string().optional(),
  mediaType: z.string().optional(),
}).refine((item) => Boolean(item.path || item.content), { message: "Report item needs a path or content." });

const cellSchema = z.object({
  sheet: z.string(),
  cell: z.string(),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  formula: z.string().optional(),
  source: z.string().optional(),
  valueHash: z.string().optional(),
});

export const reportPackTool = defineFinanceTool({
  name: "report.pack",
  title: "Build a report pack",
  description: "Build a ZIP or PDF report pack from artifacts and cell-level evidence. ZIPs include the exact source files plus report.json; PDFs summarize the same manifest.",
  category: "artifact",
  sideEffect: "artifact",
  inputSchema: z.object({
    path: z.string().min(1),
    title: z.string().min(1),
    format: z.enum(["zip", "pdf"]).optional(),
    summary: z.string().optional(),
    items: z.array(itemSchema).default([]),
    cells: z.array(cellSchema).default([]),
    lineage: z.array(z.record(z.string(), z.unknown())).default([]),
    evidence: z.unknown().optional(),
  }),
  outputSchema: z.object({
    path: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    entries: z.array(z.string()),
  }),
  async run(input) {
    const format = input.format ?? (input.path.toLowerCase().endsWith(".pdf") ? "pdf" : "zip");
    const { mkdir, readFile, writeFile } = await import("node:fs/promises");
    const { dirname, basename } = await import("node:path");
    const report = {
      schemaVersion: 1,
      title: input.title,
      summary: input.summary,
      createdAt: new Date().toISOString(),
      items: input.items.map(({ name, path, mediaType }) => ({ name, path, mediaType })),
      cells: input.cells,
      lineage: input.lineage,
      evidence: input.evidence ?? null,
    };
    let encoded: Uint8Array;
    let entries: string[];
    if (format === "pdf") {
      const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const mono = await pdf.embedFont(StandardFonts.Courier);
      const lines = [
        input.title,
        input.summary ?? "",
        "",
        `Created: ${report.createdAt}`,
        `Items: ${input.items.length}`,
        ...input.items.map((item) => `- ${item.name}${item.path ? `  ${item.path}` : ""}`),
        "",
        "Cell evidence:",
        ...input.cells.map((cell) => `${cell.sheet}!${cell.cell}  ${cell.source ?? ""}  ${cell.valueHash ?? ""}`),
        "",
        "Data lineage:",
        ...input.lineage.map((entry) => `${String(entry.stepId ?? "")}  ${String(entry.snapshotId ?? "")}  ${String((entry.rowLineage as { granularity?: unknown } | undefined)?.granularity ?? "")}  ${String(entry.queryHash ?? "")}`),
      ];
      let page = pdf.addPage();
      let y = page.getHeight() - 48;
      for (const line of lines) {
        if (y < 48) { page = pdf.addPage(); y = page.getHeight() - 48; }
        page.drawText(line.slice(0, 110), { x: 48, y, size: line === input.title ? 13 : 9, font: line === input.title ? font : mono, color: rgb(0.05, 0.12, 0.24) });
        y -= 14;
      }
      encoded = await pdf.save();
      entries = [basename(input.path)];
    } else {
      const files = [
        { name: "report.json", data: utf8Bytes(JSON.stringify(report, null, 2)) },
        { name: "README.md", data: utf8Bytes(`# ${input.title}\n\n${input.summary ?? ""}\n\nCreated: ${report.createdAt}\n`) },
        ...(input.lineage.length ? [{ name: "lineage.json", data: utf8Bytes(JSON.stringify(input.lineage, null, 2)) }] : []),
      ];
      entries = ["report.json", "README.md", ...(input.lineage.length ? ["lineage.json"] : [])];
      for (const item of input.items) {
        const safeName = item.name.replace(/[\\/]/g, "_");
        if (item.content !== undefined) {
          files.push({ name: `items/${safeName}`, data: utf8Bytes(item.content) });
          entries.push(`items/${safeName}`);
        } else if (item.path) {
          files.push({ name: `items/${safeName}`, data: new Uint8Array(await readFile(item.path)) });
          entries.push(`items/${safeName}`);
        }
      }
      encoded = await buildZip(files);
    }
    await mkdir(dirname(input.path), { recursive: true });
    await writeFile(input.path, encoded);
    return { path: input.path, sha256: await sha256(Array.from(encoded)), bytes: encoded.byteLength, entries };
  },
});

export const reportOperations: FinanceTool[] = [reportPackTool];
