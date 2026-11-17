import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { classifyDocumentText } from "../src/finance/ocr";

describe("local document OCR", () => {
  test("OCRs a rendered PDF page with the bundled local engine", async () => {
    const registry = createFinanceToolRegistry();
    const result = await registry.call("document.ocr", { path: "test-fixtures/documents/simple.pdf" }) as { text: string; confidence: number; engine: string; pages: Array<{ page: number }> };
    expect(result.engine).toBe("tesseract.js");
    expect(result.text).toContain("Yoraito PDF fixture");
    expect(result.text).toContain("Revenue 100");
    expect(result.confidence).toBeGreaterThan(50);
    expect(result.pages[0]?.page).toBe(1);
  }, 120_000);

  test("classifies document text deterministically", () => {
    const customs = classifyDocumentText("Bill of Entry No 12345 assessable value 1000");
    expect(customs.label).toBe("customs");
    const unknown = classifyDocumentText("A page with no recognisable document words");
    expect(unknown.label).toBe("unknown");
  });

  test("splits a PDF into explicit page ranges", async () => {
    const outputDir = mkdtempSync(join(tmpdir(), "yoraito-split-"));
    try {
      const registry = createFinanceToolRegistry();
      const result = await registry.call("document.split", { path: "test-fixtures/documents/simple.pdf", ranges: [{ name: "part", start: 1, end: 1 }], outputDir }) as { parts: Array<{ name: string; pages: number }> };
      expect(result.parts).toEqual([expect.objectContaining({ name: "part.pdf", pages: 1 })]);
    } finally { rmSync(outputDir, { recursive: true, force: true }); }
  });

  test("extracts a batch without losing successful files", async () => {
    const registry = createFinanceToolRegistry();
    const result = await registry.call("document.extract_batch", { paths: ["test-fixtures/documents/simple.pdf", "test-fixtures/missing.pdf"] }) as { succeeded: number; failed: number };
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(1);
  });
});
