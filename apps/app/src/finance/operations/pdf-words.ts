/**
 * Words on a PDF page with their positions, for forms whose labels and values sit in fixed columns (customs
 * declarations, for example). Plain text extraction reads such pages in content-stream order, which often puts a value
 * pages away from its label; positions let a reader take the value under a column heading instead.
 */

export type PdfWord = { text: string; x0: number; x1: number; y: number; size: number };
/** One printed line: words sharing a baseline, left to right. */
export type PdfLine = { y: number; words: PdfWord[] };
/** A page's lines from the top of the page down (PDF y grows upwards). */
export type PdfPageLines = {
  page: number; width: number; height: number; lines: PdfLine[];
  /** Characters skipped because they are drawn turned (watermarks, side labels); a page that is mostly turned text has few lines. */
  turnedChars?: number;
};

type PdfiumModule = {
  _FPDFText_LoadPage(page: number): number;
  _FPDFText_ClosePage(textPage: number): void;
  _FPDFText_CountChars(textPage: number): number;
  _FPDFText_GetUnicode(textPage: number, index: number): number;
  _FPDFText_GetCharBox(textPage: number, index: number, left: number, right: number, bottom: number, top: number): number;
  _FPDFText_GetCharOrigin(textPage: number, index: number, x: number, y: number): number;
  _FPDFText_GetFontSize(textPage: number, index: number): number;
  _FPDFText_GetCharAngle(textPage: number, index: number): number;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  HEAPF64: Float64Array;
};

/** Load pdfium, from the wasm file shipped beside the bundled sidecar when there is one. */
export async function loadPdfiumLibrary() {
  const { PDFiumLibrary } = await import("@hyzyla/pdfium");
  const { existsSync } = await import("node:fs");
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const localWasm = fileURLToPath(new URL("./pdfium.wasm", import.meta.url));
  return PDFiumLibrary.init(existsSync(localWasm) ? { wasmBinary: (await readFile(localWasm)).buffer.slice(0) } : undefined);
}

/** Characters closer than this share a baseline (in points). */
const SAME_BASELINE = 2.5;

function pageWords(module: PdfiumModule, pagePointer: number): { words: PdfWord[]; turnedChars: number } {
  const textPage = module._FPDFText_LoadPage(pagePointer);
  const buffer = module._malloc(32);
  const words: PdfWord[] = [];
  let turnedChars = 0;
  try {
    const count = module._FPDFText_CountChars(textPage);
    let current: PdfWord | null = null;
    for (let index = 0; index < count; index += 1) {
      const code = module._FPDFText_GetUnicode(textPage, index);
      const char = String.fromCodePoint(code);
      if (code < 32 || /\s/.test(char)) { current = null; continue; }
      // Watermarks ("ASSESSED COPY") and side labels are drawn turned; they are not part of any row.
      if (Math.abs(module._FPDFText_GetCharAngle(textPage, index)) > 0.01) { current = null; turnedChars += 1; continue; }
      if (!module._FPDFText_GetCharBox(textPage, index, buffer, buffer + 8, buffer + 16, buffer + 24)) { current = null; continue; }
      const left = module.HEAPF64[buffer / 8]!;
      const right = module.HEAPF64[buffer / 8 + 1]!;
      module._FPDFText_GetCharOrigin(textPage, index, buffer, buffer + 8);
      const y = module.HEAPF64[buffer / 8 + 1]!;
      const size = Math.max(module._FPDFText_GetFontSize(textPage, index), 1);
      if (current && Math.abs(current.y - y) < size * 0.3 && left >= current.x0 && left - current.x1 < size * 0.3) {
        current.text += char;
        current.x1 = Math.max(current.x1, right);
      } else {
        current = { text: char, x0: left, x1: right, y, size };
        words.push(current);
      }
    }
  } finally {
    module._free(buffer);
    module._FPDFText_ClosePage(textPage);
  }
  return { words, turnedChars };
}

export function groupLines(words: PdfWord[]): PdfLine[] {
  const sorted = [...words].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const lines: PdfLine[] = [];
  for (const word of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - word.y) < SAME_BASELINE) last.words.push(word);
    else lines.push({ y: word.y, words: [word] });
  }
  for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}

/** Every page of a PDF as positioned lines. Pages without a text layer come back with no lines. */
export async function readPdfLines(bytes: Uint8Array): Promise<PdfPageLines[]> {
  const library = await loadPdfiumLibrary();
  const document = await library.loadDocument(bytes);
  try {
    return [...document.pages()].map((page, index) => {
      const internals = page as unknown as { module: PdfiumModule; pageIdx: number };
      const { originalWidth, originalHeight } = page.getOriginalSize();
      const { words, turnedChars } = pageWords(internals.module, internals.pageIdx);
      return { page: index + 1, width: originalWidth, height: originalHeight, lines: groupLines(words), ...(turnedChars ? { turnedChars } : {}) };
    });
  } finally {
    document.destroy();
    library.destroy();
  }
}
