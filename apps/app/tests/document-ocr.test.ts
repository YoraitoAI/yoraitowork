import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { classifyDocumentText, OCR_MAX_FILE_BYTES, OCR_MAX_PAGE_PIXELS, pageScale, quarterTurn, resolveOcrLanguage, type Raster } from "../src/finance/ocr";

type OcrOut = { text: string; confidence: number; pages: Array<{ page: number; rotation?: number }>; warnings: string[] };

/** simple.pdf with its page set to display a quarter-turn clockwise, as a sideways scan renders. */
async function sidewaysPdf(dir: string): Promise<string> {
  const { PDFDocument, degrees } = await import("pdf-lib");
  const document = await PDFDocument.load(readFileSync("test-fixtures/documents/simple.pdf"));
  document.getPage(0).setRotation(degrees(90));
  const path = join(dir, "sideways.pdf");
  writeFileSync(path, await document.save());
  return path;
}

/** Page 1 of simple.pdf as an RGBA raster. */
async function renderedPage(): Promise<Raster> {
  const { PDFiumLibrary } = await import("@hyzyla/pdfium");
  const library = await PDFiumLibrary.init();
  try {
    const document = await library.loadDocument(new Uint8Array(readFileSync("test-fixtures/documents/simple.pdf")));
    try {
      const rendered = await document.getPage(0).render({ scale: 3, colorSpace: "BGRA" });
      const data = new Uint8Array(rendered.width * rendered.height * 4);
      for (let pixel = 0; pixel < rendered.width * rendered.height; pixel += 1) {
        data[pixel * 4] = rendered.data[pixel * 4 + 2] ?? 0;
        data[pixel * 4 + 1] = rendered.data[pixel * 4 + 1] ?? 0;
        data[pixel * 4 + 2] = rendered.data[pixel * 4] ?? 0;
        data[pixel * 4 + 3] = rendered.data[pixel * 4 + 3] ?? 255;
      }
      return { width: rendered.width, height: rendered.height, data };
    } finally { document.destroy(); }
  } finally { library.destroy(); }
}

describe("local document OCR", () => {
  test("OCRs a rendered PDF page with the bundled local engine", async () => {
    const registry = createFinanceToolRegistry();
    const result = await registry.call("document.ocr", { path: "test-fixtures/documents/simple.pdf" }) as { text: string; confidence: number; engine: string; pages: Array<{ page: number }> };
    expect(result.engine).toBe("tesseract.js");
    expect(result.text).toContain("Yoraito PDF fixture");
    expect(result.text).toContain("Revenue 100");
    expect(result.confidence).toBeGreaterThan(50);
    expect(result.pages[0]?.page).toBe(1);
    expect((result.pages[0] as { rotation?: number }).rotation).toBeUndefined();
  }, 120_000);

  test("reads a PDF page printed sideways by turning it, and says so", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-ocr-turn-"));
    try {
      const registry = createFinanceToolRegistry();
      const result = await registry.call("document.ocr", { path: await sidewaysPdf(dir) }) as OcrOut;
      expect(result.text).toContain("Yoraito PDF fixture");
      expect(result.text).toContain("Revenue 100");
      expect(result.confidence).toBeGreaterThan(60);
      expect(result.pages[0]?.rotation).toBe(270);
      expect(result.warnings.join(" ")).toContain("Page 1 (270°) was sideways or upside down");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 240_000);

  test("reads a sideways PNG by turning it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-ocr-png-"));
    try {
      const { PNG } = await import("pngjs");
      const turned = quarterTurn(await renderedPage(), 1);
      const png = new PNG({ width: turned.width, height: turned.height });
      png.data.set(turned.data);
      const path = join(dir, "sideways.png");
      writeFileSync(path, PNG.sync.write(png));
      const registry = createFinanceToolRegistry();
      const result = await registry.call("document.ocr", { path }) as OcrOut;
      expect(result.text).toContain("Revenue 100");
      expect(result.pages[0]?.rotation).toBe(270);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 240_000);

  test("a page that would render too large is read at a smaller scale; a normal page is not", () => {
    expect(pageScale(612, 792, 3)).toBe(3);
    const scale = pageScale(5000, 5000, 3);
    expect(scale).toBeLessThan(3);
    expect(Math.round(5000 * scale) * Math.round(5000 * scale)).toBeLessThanOrEqual(OCR_MAX_PAGE_PIXELS * 1.001);
  });

  test("refuses a file over the size limit, with its size", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-ocr-big-"));
    try {
      const path = join(dir, "huge.pdf");
      writeFileSync(path, Buffer.alloc(OCR_MAX_FILE_BYTES + 1048576));
      const registry = createFinanceToolRegistry();
      await expect(registry.call("document.ocr", { path })).rejects.toThrow(/101.0 MB, over the 100 MB limit/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a language that is not shipped is refused with the ones that are, before the file is read", async () => {
    const registry = createFinanceToolRegistry();
    // The file does not exist: the language is checked first, so this is the error, not a missing-file error.
    await expect(registry.call("document.ocr", { path: "/no/such/file.pdf", language: "hin" })).rejects.toThrow(/OCR language "hin" is not available in this install. Available: eng./);
    expect(resolveOcrLanguage()).toBe("eng");
    expect(resolveOcrLanguage(" ENG ")).toBe("eng");
    expect(() => resolveOcrLanguage("../eng")).toThrow("is not available");
  });

  test("the language read in is reported", async () => {
    const registry = createFinanceToolRegistry();
    const out = await registry.call("document.ocr", { path: "test-fixtures/documents/simple.pdf", language: "eng" }) as { language: string };
    expect(out.language).toBe("eng");
  });

  test("quarterTurn moves every pixel exactly", () => {
    // 2 x 1 image: red, green. A clockwise quarter-turn makes it 1 x 2: red on top, green below; a half-turn swaps them.
    const image: Raster = { width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) };
    expect(quarterTurn(image, 1)).toEqual({ width: 1, height: 2, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) });
    expect(quarterTurn(image, 2)).toEqual({ width: 2, height: 1, data: new Uint8Array([0, 255, 0, 255, 255, 0, 0, 255]) });
    expect(quarterTurn(image, 3)).toEqual({ width: 1, height: 2, data: new Uint8Array([0, 255, 0, 255, 255, 0, 0, 255]) });
    expect(quarterTurn(image, 4)).toBe(image);
  });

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
