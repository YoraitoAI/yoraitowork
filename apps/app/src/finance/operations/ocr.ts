import { z } from "zod";

import { classifyDocumentText, ocrFile } from "../ocr";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { documentExtractTool } from "./document";

const ocrPageSchema = z.object({ page: z.number().int().positive(), text: z.string(), confidence: z.number(), rotation: z.number().int().optional() });

const documentOcr = defineFinanceTool({
  name: "document.ocr",
  title: "OCR a document",
  description: "Render a PDF or read an image and run the bundled local Tesseract OCR engine. Returns text, page confidence, the engine, and warnings. A page that reads badly is also tried turned a quarter, half and three-quarters; a page read turned carries its rotation and a warning. No cloud OCR is used.",
  category: "data",
  sideEffect: "read",
  exposure: "internal",
  inputSchema: z.object({
    path: z.string().min(1),
    maxPages: z.number().int().positive().max(200).optional(),
    scale: z.number().positive().max(6).optional(),
    /** The language to read in. Only languages shipped with the app are accepted (the default is English); the error lists them. */
    language: z.string().min(1).optional(),
  }),
  outputSchema: z.object({
    path: z.string(),
    language: z.string(),
    text: z.string(),
    confidence: z.number(),
    engine: z.string(),
    pages: z.array(ocrPageSchema),
    warnings: z.array(z.string()),
    sha256: z.string(),
  }),
  async run(input) {
    return { path: input.path, ...(await ocrFile(input)) };
  },
});

const documentClassify = defineFinanceTool({
  name: "document.classify",
  title: "Classify a document",
  description: "Classify document text with deterministic patterns. Pass labels to supply a flow-specific template; otherwise generic invoice, customs, statement, and purchase-order patterns are used. Returns scores and never guesses when nothing matches.",
  category: "data",
  sideEffect: "read",
  exposure: "internal",
  inputSchema: z.object({
    text: z.string().optional(),
    path: z.string().optional(),
    format: z.enum(["text", "pdf", "docx"]).optional(),
    labels: z.array(z.object({ label: z.string().min(1), patterns: z.array(z.string().min(1)).min(1) })).optional(),
  }),
  outputSchema: z.object({
    label: z.string(),
    confidence: z.number(),
    scores: z.array(z.object({ label: z.string(), score: z.number() })),
  }),
  async run(input) {
    let text = input.text ?? "";
    if (!text.trim() && input.path) {
      const extracted = await documentExtractTool.run({ path: input.path, ...(input.format ? { format: input.format } : {}) }) as { text: string };
      text = extracted.text;
    }
    if (!text.trim()) throw new Error("Document text is required for classification.");
    return classifyDocumentText(text, input.labels);
  },
});

const documentSplit = defineFinanceTool({
  name: "document.split",
  title: "Split a PDF",
  description: "Split a PDF into named page ranges. Page ranges are explicit and 1-based; no file-name guessing is used. The output files keep their source page numbers in the result for provenance.",
  category: "data",
  sideEffect: "artifact",
  exposure: "internal",
  inputSchema: z.object({
    path: z.string().min(1),
    ranges: z.array(z.object({ name: z.string().min(1), start: z.number().int().positive(), end: z.number().int().positive() })).min(1),
    outputDir: z.string().optional(),
  }),
  outputSchema: z.object({
    source: z.string(),
    parts: z.array(z.object({ name: z.string(), path: z.string(), start: z.number().int(), end: z.number().int(), pages: z.number().int() })),
  }),
  async run(input) {
    const { PDFDocument } = await import("pdf-lib");
    const { readFile, writeFile, mkdir } = await import("node:fs/promises");
    const { dirname, join } = await import("node:path");
    const source = await PDFDocument.load(await readFile(input.path));
    const count = source.getPageCount();
    const outputDir = input.outputDir?.trim() || dirname(input.path);
    await mkdir(outputDir, { recursive: true });
    const parts: Array<{ name: string; path: string; start: number; end: number; pages: number }> = [];
    for (const range of input.ranges) {
      if (range.start > range.end) throw new Error(`${range.name}: start page ${range.start} is after end page ${range.end}.`);
      if (range.end > count) throw new Error(`${range.name}: page ${range.end} is past the last page (${count}).`);
      const document = await PDFDocument.create();
      const indexes = Array.from({ length: range.end - range.start + 1 }, (_, index) => range.start - 1 + index);
      const pages = await document.copyPages(source, indexes);
      for (const page of pages) document.addPage(page);
      const name = /\.pdf$/i.test(range.name) ? range.name : `${range.name}.pdf`;
      const path = join(outputDir, name);
      await writeFile(path, await document.save());
      parts.push({ name, path, start: range.start, end: range.end, pages: indexes.length });
    }
    return { source: input.path, parts };
  },
});

const documentExtractBatch = defineFinanceTool({
  name: "document.extract_batch",
  title: "Extract several documents",
  description: "Extract text from a bounded list of documents. Each item succeeds or fails on its own, so one unreadable file does not discard the rest. Deterministic and read-only.",
  category: "data",
  sideEffect: "read",
  exposure: "internal",
  inputSchema: z.object({
    paths: z.array(z.string().min(1)).min(1).max(200),
    format: z.enum(["text", "pdf", "docx"]).optional(),
    maxChars: z.number().int().positive().max(2_000_000).optional(),
  }),
  outputSchema: z.object({
    results: z.array(z.object({ path: z.string(), ok: z.boolean(), text: z.string().optional(), sha256: z.string().optional(), engine: z.string().optional(), warnings: z.array(z.string()).optional(), error: z.string().optional() })),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  async run(input) {
    const results: Array<{ path: string; ok: boolean; text?: string; sha256?: string; engine?: string; warnings?: string[]; error?: string }> = [];
    for (const path of input.paths) {
      try {
        const result = await documentExtractTool.run({ path, ...(input.format ? { format: input.format } : {}), ...(input.maxChars ? { maxChars: input.maxChars } : {}) }) as { text: string; sha256: string; engine: string; warnings?: string[] };
        results.push({ path, ok: true, text: result.text, sha256: result.sha256, engine: result.engine, ...(result.warnings ? { warnings: result.warnings } : {}) });
      } catch (error) {
        results.push({ path, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { results, succeeded: results.filter((result) => result.ok).length, failed: results.filter((result) => !result.ok).length };
  },
});

export const documentOcrTools: FinanceTool[] = [documentOcr, documentClassify, documentSplit, documentExtractBatch];
