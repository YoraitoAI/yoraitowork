export type OcrPage = { page: number; text: string; confidence: number };
export type OcrResult = { text: string; confidence: number; engine: string; pages: OcrPage[]; warnings: string[]; sha256: string };

type TesseractModule = typeof import("tesseract.js");

async function requireFromHere() {
  const { createRequire } = await import("node:module");
  return createRequire(import.meta.url);
}

export function ocrEngineAvailability(): { engine: "tesseract.js"; available: true; language: "eng" } {
  return { engine: "tesseract.js", available: true, language: "eng" };
}

async function pdfiumWasmBinary(): Promise<ArrayBuffer | undefined> {
  const { existsSync } = await import("node:fs");
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  for (const candidate of ["./pdfium.wasm", "../operations/pdfium.wasm", "../../operations/pdfium.wasm"]) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return (await readFile(path)).buffer.slice(0);
  }
  return undefined;
}

/**
 * The folder of tesseract.js-core. The packaged sidecar has it beside tesseract.js in its own node_modules. In a pnpm workspace it is
 * only a dependency of tesseract.js, so it does not resolve from this app; it is then found from tesseract.js's own location.
 */
async function tesseractCorePath(require: NodeJS.Require): Promise<string> {
  try {
    return require.resolve("tesseract.js-core/package.json").replace(/package\.json$/, "");
  } catch {
    const { createRequire } = await import("node:module");
    const fromTesseract = createRequire(require.resolve("tesseract.js/package.json"));
    return fromTesseract.resolve("tesseract.js-core/package.json").replace(/package\.json$/, "");
  }
}

async function createOcrWorker() {
  const require = await requireFromHere();
  const tesseract = require("tesseract.js") as TesseractModule;
  const data = require("@tesseract.js-data/eng") as { langPath: string };
  const corePath = await tesseractCorePath(require);
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const cachePath = process.env.YORAITO_OCR_CACHE_DIR?.trim() || join(tmpdir(), "yoraito-ocr-cache");
  return tesseract.createWorker("eng", 1, {
    corePath,
    langPath: data.langPath,
    gzip: true,
    ...(cachePath ? { cachePath } : {}),
  });
}

async function recognize(image: Uint8Array): Promise<{ text: string; confidence: number }> {
  const worker = await createOcrWorker();
  try {
    const result = await worker.recognize(image as unknown as Parameters<typeof worker.recognize>[0]);
    return { text: result.data.text.trim(), confidence: Number(result.data.confidence ?? 0) };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

export async function ocrFile(input: { path: string; maxPages?: number; scale?: number; notes?: string[] }): Promise<OcrResult> {
  const { readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const bytes = new Uint8Array(await readFile(input.path));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const lower = input.path.toLowerCase();
  const warnings = [...(input.notes ?? [])];
  if (lower.endsWith(".pdf")) {
    const { PDFiumLibrary } = await import("@hyzyla/pdfium");
    const wasmBinary = await pdfiumWasmBinary();
    const library = await PDFiumLibrary.init(wasmBinary ? { wasmBinary } : undefined);
    const pages: OcrPage[] = [];
    try {
      const document = await library.loadDocument(bytes);
      try {
        const pageCount = document.getPageCount();
        const limit = Math.min(pageCount, input.maxPages ?? 25);
        if (pageCount > limit) warnings.push(`Only the first ${limit} of ${pageCount} pages were OCRed.`);
        for (let index = 0; index < limit; index += 1) {
          const page = document.getPage(index);
          const rendered = await page.render({ scale: input.scale ?? 3, colorSpace: "BGRA" });
          const { PNG } = await import("pngjs");
          const png = new PNG({ width: rendered.width, height: rendered.height });
          for (let pixel = 0; pixel < rendered.width * rendered.height; pixel += 1) {
            png.data[pixel * 4] = rendered.data[pixel * 4 + 2] ?? 0;
            png.data[pixel * 4 + 1] = rendered.data[pixel * 4 + 1] ?? 0;
            png.data[pixel * 4 + 2] = rendered.data[pixel * 4] ?? 0;
            png.data[pixel * 4 + 3] = rendered.data[pixel * 4 + 3] ?? 255;
          }
          const recognized = await recognize(new Uint8Array(PNG.sync.write(png)));
          pages.push({ page: index + 1, ...recognized });
        }
      } finally {
        document.destroy();
      }
    } finally {
      library.destroy();
    }
    const text = pages.map((page) => page.text).join("\n\n");
    const confidence = pages.length ? pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length : 0;
    if (pages.some((page) => !page.text)) warnings.push("One or more pages produced no OCR text. They may be blank, handwritten, or too low quality.");
    return { text, confidence, engine: "tesseract.js", pages, warnings, sha256 };
  }
  const recognized = await recognize(bytes);
  return { text: recognized.text, confidence: recognized.confidence, engine: "tesseract.js", pages: [{ page: 1, ...recognized }], warnings, sha256 };
}

export type Classification = { label: string; confidence: number; scores: Array<{ label: string; score: number }> };

const DEFAULT_LABELS: Array<{ label: string; patterns: RegExp[] }> = [
  { label: "invoice", patterns: [/\binvoice\b/i, /\btax invoice\b/i, /\binv(?:oice)?\s*(?:no|number|#)/i] },
  { label: "customs", patterns: [/\bbill of entry\b/i, /\b(b\/e|be)\s*(?:no|number|#)/i, /\bcustoms\b/i, /\bassessable value\b/i] },
  { label: "statement", patterns: [/\bstatement\b/i, /\bopening balance\b/i, /\bclosing balance\b/i, /\bdebit\b.*\bcredit\b/i] },
  { label: "purchase_order", patterns: [/\bpurchase order\b/i, /\bpo\s*(?:no|number|#)/i] },
];

export function classifyDocumentText(text: string, labels: Array<{ label: string; patterns: string[] }> = []): Classification {
  const configured = labels.length
    ? labels.map((label) => ({ label: label.label, patterns: label.patterns.map((pattern) => new RegExp(pattern, "i")) }))
    : DEFAULT_LABELS;
  const scores = configured.map((label) => ({
    label: label.label,
    score: label.patterns.reduce((score, pattern) => score + (pattern.test(text) ? 1 : 0), 0),
  }));
  const best = scores.reduce((current, scored) => scored.score > current.score ? scored : current, { label: "unknown", score: 0 });
  const total = scores.reduce((sum, scored) => sum + scored.score, 0);
  return {
    label: best.score > 0 ? best.label : "unknown",
    confidence: total ? best.score / total : 0,
    scores,
  };
}
