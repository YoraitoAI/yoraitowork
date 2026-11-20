/** `rotation`: the clockwise quarter-turn (0, 90, 180 or 270 degrees) the page was read at; set when it was not read upright. */
export type OcrPage = { page: number; text: string; confidence: number; rotation?: number };
export type OcrResult = { text: string; confidence: number; engine: string; language: string; pages: OcrPage[]; warnings: string[]; sha256: string };

type TesseractModule = typeof import("tesseract.js");

async function requireFromHere() {
  const { createRequire } = await import("node:module");
  return createRequire(import.meta.url);
}

/**
 * The languages whose recognition data ships with the app, one `@tesseract.js-data/<code>` package each. Adding a language is
 * adding its package, listing it here and in the installer copy (scripts/copy-finance-assets.mjs).
 */
export const OCR_LANGUAGES: readonly string[] = ["eng"];
export const DEFAULT_OCR_LANGUAGE = "eng";

/** The language to read in: the one asked for, or English. One that is not shipped is refused with the ones that are, never read as English. */
export function resolveOcrLanguage(requested?: string): string {
  const language = (requested ?? DEFAULT_OCR_LANGUAGE).trim().toLowerCase();
  if (!OCR_LANGUAGES.includes(language)) {
    throw new Error(`OCR language "${requested}" is not available in this install. Available: ${OCR_LANGUAGES.join(", ")}.`);
  }
  return language;
}

export function ocrEngineAvailability(): { engine: "tesseract.js"; available: true; language: string; languages: readonly string[] } {
  return { engine: "tesseract.js", available: true, language: DEFAULT_OCR_LANGUAGE, languages: OCR_LANGUAGES };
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

async function createOcrWorker(language: string) {
  const require = await requireFromHere();
  const tesseract = require("tesseract.js") as TesseractModule;
  const data = require(`@tesseract.js-data/${language}`) as { langPath: string };
  const corePath = await tesseractCorePath(require);
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const cachePath = process.env.YORAITO_OCR_CACHE_DIR?.trim() || join(tmpdir(), "yoraito-ocr-cache");
  return tesseract.createWorker(language, 1, {
    corePath,
    langPath: data.langPath,
    gzip: true,
    ...(cachePath ? { cachePath } : {}),
  });
}

type Recognized = { text: string; confidence: number };
type Recognizer = (image: Uint8Array) => Promise<Recognized>;

/** An RGBA image, row by row. */
export type Raster = { width: number; height: number; data: Uint8Array };

/** Largest file read, in bytes. A bigger file is refused, with its size, rather than loaded whole into memory. */
export const OCR_MAX_FILE_BYTES = 100 * 1024 * 1024;
/** Most pixels in one page image. A page that would render larger is read at a smaller scale, and the warning says so. */
export const OCR_MAX_PAGE_PIXELS = 36_000_000;
/** Longest the pages of one file may take. When it runs out, the pages read so far are returned with a warning naming the rest. */
export const OCR_TIME_BUDGET_MS = 10 * 60 * 1000;

/** The render scale for a page of this size in points: the one asked for, or the largest that keeps the image within the pixel cap. */
export function pageScale(width: number, height: number, wanted: number): number {
  return Math.min(wanted, Math.sqrt(OCR_MAX_PAGE_PIXELS / Math.max(1, width * height)));
}

/** A page read below this confidence is tried at the other quarter-turns (scans printed or photographed sideways). */
export const ROTATION_PROBE_BELOW = 60;

/** Turn an image clockwise by `turns` quarter-turns, pixel for pixel (Tesseract's own rotation crops a quarter-turned page). */
export function quarterTurn(image: Raster, turns: number): Raster {
  const t = ((turns % 4) + 4) % 4;
  if (t === 0) return image;
  const { width: w, height: h, data } = image;
  const outWidth = t === 2 ? w : h;
  const outHeight = t === 2 ? h : w;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [nx, ny] = t === 1 ? [h - 1 - y, x] : t === 2 ? [w - 1 - x, h - 1 - y] : [y, w - 1 - x];
      out.set(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (ny * outWidth + nx) * 4);
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

/** Every `factor`-th pixel in each direction: a quick, smaller copy for trying orientations. */
function shrink(image: Raster, factor: number): Raster {
  if (factor <= 1) return image;
  const width = Math.max(1, Math.floor(image.width / factor));
  const height = Math.max(1, Math.floor(image.height / factor));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = ((y * factor) * image.width + x * factor) * 4;
      data.set(image.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

async function pngBytes(image: Raster): Promise<Uint8Array> {
  const { PNG } = await import("pngjs");
  const png = new PNG({ width: image.width, height: image.height });
  png.data.set(image.data);
  return new Uint8Array(PNG.sync.write(png));
}

/**
 * Read one page. When it reads badly upright, the other three quarter-turns are tried on a half-size copy, and the best one is read
 * again at full size; it is kept only if it reads better than upright.
 */
async function readPage(image: Raster, recognize: Recognizer, upright?: Recognized): Promise<Recognized & { rotation: number }> {
  const first = upright ?? await recognize(await pngBytes(image));
  if (first.confidence >= ROTATION_PROBE_BELOW) return { ...first, rotation: 0 };
  const probe = shrink(image, Math.max(image.width, image.height) > 1600 ? 2 : 1);
  let best = { turns: 0, confidence: (await recognize(await pngBytes(probe))).confidence };
  for (const turns of [1, 2, 3]) {
    const { confidence } = await recognize(await pngBytes(quarterTurn(probe, turns)));
    if (confidence > best.confidence) best = { turns, confidence };
  }
  if (best.turns === 0) return { ...first, rotation: 0 };
  const turned = await recognize(await pngBytes(quarterTurn(image, best.turns)));
  return turned.confidence > first.confidence ? { ...turned, rotation: best.turns * 90 } : { ...first, rotation: 0 };
}

/** A PNG's pixels, for trying a badly read image at other orientations; null for other image types. */
async function decodePng(bytes: Uint8Array): Promise<Raster | null> {
  if (!(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) return null;
  // Width and height sit in the header; a file that claims more pixels than a page may have is not decoded.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 24 && view.getUint32(16) * view.getUint32(20) > OCR_MAX_PAGE_PIXELS) return null;
  const { PNG } = await import("pngjs");
  const png = PNG.sync.read(Buffer.from(bytes));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

function turnedWarning(pages: Array<{ page: number; rotation?: number }>): string | null {
  const turned = pages.filter((page) => page.rotation);
  if (!turned.length) return null;
  return `${turned.length === 1 ? "Page" : "Pages"} ${turned.map((page) => `${page.page} (${page.rotation}°)`).join(", ")} ${turned.length === 1 ? "was" : "were"} sideways or upside down and ${turned.length === 1 ? "was" : "were"} read turned clockwise as shown.`;
}

export async function ocrFile(input: { path: string; maxPages?: number; scale?: number; language?: string; notes?: string[] }): Promise<OcrResult> {
  // Checked first, before the file is read: a language that is not shipped costs nothing to refuse.
  const language = resolveOcrLanguage(input.language);
  const { readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const { stat } = await import("node:fs/promises");
  const size = (await stat(input.path)).size;
  if (size > OCR_MAX_FILE_BYTES) {
    throw new Error(`${input.path} is ${(size / 1048576).toFixed(1)} MB, over the ${OCR_MAX_FILE_BYTES / 1048576} MB limit OCR reads. Split the file or reduce its size and try again.`);
  }
  const bytes = new Uint8Array(await readFile(input.path));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const lower = input.path.toLowerCase();
  const warnings = [...(input.notes ?? [])];
  // One engine for the whole file: starting a worker loads the engine and the language data, which used to happen for every page.
  const worker = await createOcrWorker(language);
  const recognize: Recognizer = async (image) => {
    const result = await worker.recognize(image as unknown as Parameters<typeof worker.recognize>[0]);
    return { text: result.data.text.trim(), confidence: Number(result.data.confidence ?? 0) };
  };
  try {
    return { ...(await ocrWith(recognize, bytes, lower, sha256, warnings, input)), language };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}

async function ocrWith(
  recognize: Recognizer, bytes: Uint8Array, lower: string, sha256: string, warnings: string[], input: { maxPages?: number; scale?: number },
): Promise<Omit<OcrResult, "language">> {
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
        const started = Date.now();
        const shrunk: number[] = [];
        for (let index = 0; index < limit; index += 1) {
          if (Date.now() - started > OCR_TIME_BUDGET_MS) {
            warnings.push(`OCR stopped after ${Math.round(OCR_TIME_BUDGET_MS / 60000)} minutes. Pages ${index + 1} to ${limit} were not read.`);
            break;
          }
          const page = document.getPage(index);
          const { originalWidth, originalHeight } = page.getOriginalSize();
          const wanted = input.scale ?? 3;
          const scale = pageScale(originalWidth, originalHeight, wanted);
          if (scale < wanted) shrunk.push(index + 1);
          const rendered = await page.render({ scale, colorSpace: "BGRA" });
          const raster: Raster = { width: rendered.width, height: rendered.height, data: new Uint8Array(rendered.width * rendered.height * 4) };
          for (let pixel = 0; pixel < rendered.width * rendered.height; pixel += 1) {
            raster.data[pixel * 4] = rendered.data[pixel * 4 + 2] ?? 0;
            raster.data[pixel * 4 + 1] = rendered.data[pixel * 4 + 1] ?? 0;
            raster.data[pixel * 4 + 2] = rendered.data[pixel * 4] ?? 0;
            raster.data[pixel * 4 + 3] = rendered.data[pixel * 4 + 3] ?? 255;
          }
          const { rotation, ...recognized } = await readPage(raster, recognize);
          pages.push({ page: index + 1, ...recognized, ...(rotation ? { rotation } : {}) });
        }
        if (shrunk.length) warnings.push(`${shrunk.length === 1 ? "Page" : "Pages"} ${shrunk.join(", ")} ${shrunk.length === 1 ? "is" : "are"} very large and ${shrunk.length === 1 ? "was" : "were"} read at a lower resolution to stay within memory. Small print may be missed.`);
      } finally {
        document.destroy();
      }
    } finally {
      library.destroy();
    }
    const text = pages.map((page) => page.text).join("\n\n");
    const confidence = pages.length ? pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length : 0;
    if (pages.some((page) => !page.text)) warnings.push("One or more pages produced no OCR text. They may be blank, handwritten, or too low quality.");
    const turned = turnedWarning(pages);
    if (turned) warnings.push(turned);
    return { text, confidence, engine: "tesseract.js", pages, warnings, sha256 };
  }
  // An image is read as given first (Tesseract applies its EXIF orientation). Only a PNG can be turned and tried again here.
  const upright = await recognize(bytes);
  let page: OcrPage = { page: 1, ...upright };
  if (upright.confidence < ROTATION_PROBE_BELOW) {
    const raster = await decodePng(bytes);
    if (raster) {
      const { rotation, ...recognized } = await readPage(raster, recognize, upright);
      page = { page: 1, ...recognized, ...(rotation ? { rotation } : {}) };
    } else {
      warnings.push(`The image read at low confidence (${Math.round(upright.confidence)}). If it is sideways, turn it upright or save it as PNG or PDF; only a PNG of up to ${OCR_MAX_PAGE_PIXELS / 1_000_000} million pixels, or a PDF, is tried at other orientations.`);
    }
  }
  const turned = turnedWarning([page]);
  if (turned) warnings.push(turned);
  return { text: page.text, confidence: page.confidence, engine: "tesseract.js", pages: [page], warnings, sha256 };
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
