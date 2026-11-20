import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { loadPdfiumLibrary } from "./pdf-words";

const MAX_BYTES = 5 * 1024 * 1024;
// A Word file is mostly screenshots; only word/document.xml is read, so it may be much larger than a text file.
const MAX_DOCX_BYTES = 100 * 1024 * 1024;

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text of one table cell with its tags removed but its entities left for the final pass; paragraphs and breaks become spaces. */
function rawCellText(xml: string): string {
  return xml
    .replace(/<w:tab\s*\/>/g, " ")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, " ")
    .replace(/<\/w:p>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A table row becomes one paragraph, its cells joined with " | ", so the rows and columns of a table stay readable. */
function tableRowsToParagraphs(xml: string): string {
  return xml.replace(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g, (_row, inner: string) => {
    const cells = [...inner.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map((match) => rawCellText(match[1] ?? ""));
    return `<w:p><w:r><w:t>${cells.join(" | ")}</w:t></w:r></w:p>`;
  });
}

/** Turn the XML of a Word part into plain text: one line per paragraph, tabs kept, one line per table row (cells separated by " | "). */
export function wordXmlToText(xml: string): string {
  return tableRowsToParagraphs(xml)
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
      if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      return XML_ENTITIES[entity] ?? "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The text of a Word file is small, but the archive also holds screenshots, so the strict shared zip reader (24 MiB per
// entry, 96 MiB total) would reject real SOPs. This reads ONLY word/document.xml and caps what it may inflate to.
const MAX_DOCX_XML_BYTES = 20 * 1024 * 1024;

/** The text-bearing parts of a Word file, and how many images it holds. Headers and footers carry things like the document number and effective date. */
export type WordParts = { body: string; headers: string[]; footers: string[]; footnotes: string[]; endnotes: string[]; comments: string[]; images: number };

const WORD_TEXT_PART = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;
const MAX_DOCX_TOTAL_XML_BYTES = 40 * 1024 * 1024;

export async function readWordParts(bytes: Uint8Array): Promise<WordParts> {
  const { inflateRawSync } = await import("node:zlib");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 22 - 65535); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("it is not a ZIP archive.");
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cursor === 0xffffffff) throw new Error("ZIP64 archives are not supported.");
  const parts: WordParts = { body: "", headers: [], footers: [], footnotes: [], endnotes: [], comments: [], images: 0 };
  let hasBody = false;
  let inflated = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) throw new Error("the ZIP directory is damaged.");
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (name.startsWith("word/media/")) {
      parts.images += 1;
    } else if (WORD_TEXT_PART.test(name)) {
      if (uncompressedSize > MAX_DOCX_XML_BYTES) throw new Error(`the document text is ${uncompressedSize} bytes; the limit is ${MAX_DOCX_XML_BYTES}.`);
      inflated += uncompressedSize;
      if (inflated > MAX_DOCX_TOTAL_XML_BYTES) throw new Error(`the document's text parts add up to more than ${MAX_DOCX_TOTAL_XML_BYTES} bytes.`);
      if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("the ZIP entry header is damaged.");
      const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
      const raw = bytes.subarray(dataStart, dataStart + compressedSize);
      if (dataStart + compressedSize > bytes.byteLength) throw new Error("the ZIP entry is truncated.");
      let xml: string;
      if (method === 0) {
        xml = new TextDecoder().decode(raw);
      } else if (method === 8) {
        try {
          xml = new TextDecoder().decode(inflateRawSync(raw, { maxOutputLength: MAX_DOCX_XML_BYTES }));
        } catch (error) {
          throw new Error(error instanceof RangeError ? `the document text exceeds ${MAX_DOCX_XML_BYTES} bytes.` : `the document text could not be decompressed (${error instanceof Error ? error.message : String(error)}).`);
        }
      } else {
        throw new Error(`unsupported ZIP compression method ${method}.`);
      }
      const kind = /^word\/(document|header|footer|footnotes|endnotes|comments)/.exec(name)?.[1];
      if (kind === "document") { parts.body = xml; hasBody = true; }
      else if (kind === "header") parts.headers.push(xml);
      else if (kind === "footer") parts.footers.push(xml);
      else if (kind === "footnotes") parts.footnotes.push(xml);
      else if (kind === "endnotes") parts.endnotes.push(xml);
      else if (kind === "comments") parts.comments.push(xml);
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (!hasBody) throw new Error("it has no word/document.xml.");
  return parts;
}

/** Only the body XML, for callers that want just that. */
export async function readWordBodyXml(bytes: Uint8Array): Promise<string> {
  return (await readWordParts(bytes)).body;
}

/** A text file has no NUL bytes in its first 8 KB; a Word/Excel/zip/image file does. */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  for (const byte of head) if (byte === 0) return true;
  return false;
}

/**
 * A page with graphics (an image, or at least GRAPHICS_PATHS vector paths) and fewer characters than LITTLE_TEXT_CHARS is reported:
 * a scan with notes, stamps or a reference typed on top, or a document whose text was turned into outlines. Its text layer is not
 * empty, so the page looks read, but most of what it shows was not.
 */
export const LITTLE_TEXT_CHARS = 200;
export const GRAPHICS_PATHS = 200;

export const documentExtractTool = defineFinanceTool({
  name: "document.extract",
  title: "Extract document text",
  description: "Extract bounded text from UTF-8/text documents, Word (.docx) files, or PDFs (pdfium, or the local pdftotext binary). Fails explicitly when a file is binary and unsupported or a PDF engine is unavailable.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    path: z.string().min(1),
    format: z.enum(["text", "pdf", "docx"]).optional(),
    maxChars: z.number().int().positive().max(2_000_000).optional(),
  }),
  outputSchema: z.object({
    path: z.string(),
    format: z.enum(["text", "pdf", "docx"]),
    text: z.string(),
    chars: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    engine: z.string(),
    /** Word: which parts were read besides the body (header, footer, footnotes, endnotes, comments). */
    parts: z.array(z.string()).optional(),
    /**
     * PDF: the page count, the characters read from each page, the pages (1-based) that had no text at all, and the pages that are
     * mostly graphics with only a little text on them (see LITTLE_TEXT_CHARS; pdfium only). Neither kind of page was really read.
     */
    pages: z.object({
      count: z.number().int().nonnegative(),
      charsPerPage: z.array(z.number().int().nonnegative()),
      withoutText: z.array(z.number().int().positive()),
      littleTextOverGraphics: z.array(z.number().int().positive()),
    }).optional(),
    /** Anything the reader could not or did not read, so a document is never taken as fully read when it was not. */
    warnings: z.array(z.string()).optional(),
  }),
  async run(input) {
    const { readFile, stat } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const size = (await stat(input.path)).size;
    const lower = input.path.toLowerCase();
    const format = input.format ?? (lower.endsWith(".pdf") ? "pdf" : lower.endsWith(".docx") ? "docx" : "text");
    const limit = format === "docx" ? MAX_DOCX_BYTES : MAX_BYTES;
    if (size > limit) throw new Error(`Document is ${size} bytes; the limit is ${limit}.`);
    const bytes = await readFile(input.path);
    let text: string;
    let engine: string;
    let pageTexts: string[] | undefined;
    // pdfium only: whether each page is mostly graphics (an image, or many vector paths).
    let graphicsPerPage: boolean[] | undefined;
    // True when the PDF was read by the fallback, so pages with graphics and little text could not be told apart.
    let graphicsUnchecked = false;
    let wordSections: string[] | undefined;
    let images = 0;
    if (format === "pdf") {
      try {
        const library = await loadPdfiumLibrary();
        const document = await library.loadDocument(bytes);
        try {
          const pdfPages = [...document.pages()];
          pageTexts = pdfPages.map((page) => page.getText());
          graphicsPerPage = pdfPages.map((page) => {
            let images = 0;
            let paths = 0;
            for (const object of page.objects()) {
              if (object.type === "image") images += 1;
              else if (object.type === "path") paths += 1;
            }
            return images > 0 || paths >= GRAPHICS_PATHS;
          });
          text = pageTexts.join("\n");
        } finally {
          document.destroy();
          library.destroy();
        }
        engine = "pdfium";
      } catch (pdfiumError) {
        const { execFile } = await import("node:child_process");
        text = await new Promise<string>((resolve, reject) => {
          execFile("pdftotext", ["-layout", input.path, "-"], { timeout: 30_000, maxBuffer: MAX_BYTES * 4 }, (error, stdout) => {
            if (error) reject(new Error(`PDF extraction unavailable. ${pdfiumError instanceof Error ? pdfiumError.message : String(pdfiumError)}; ${error.message}`));
            else resolve(stdout);
          });
        });
        // pdftotext ends every page with a form feed.
        pageTexts = text.split("\f");
        if (pageTexts.length > 0 && (pageTexts[pageTexts.length - 1] ?? "").trim() === "") pageTexts.pop();
        engine = "pdftotext";
        graphicsUnchecked = true;
      }
    } else if (format === "docx") {
      let parts: WordParts;
      try {
        parts = await readWordParts(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      } catch (error) {
        throw new Error(`Not a readable Word (.docx) file: ${error instanceof Error ? error.message : String(error)}`);
      }
      // The body comes as it is. Headers, footers, notes and comments follow under a label, each distinct text once
      // (a document repeats the same header for first, even and odd pages).
      const section = (label: string, xmls: string[]): string => {
        const texts = [...new Set(xmls.map(wordXmlToText).filter(Boolean))];
        return texts.length ? `[${label}]\n${texts.join("\n")}` : "";
      };
      const extras: Array<[string, string]> = [
        ["Header", section("Header", parts.headers)],
        ["Footer", section("Footer", parts.footers)],
        ["Footnotes", section("Footnotes", parts.footnotes)],
        ["Endnotes", section("Endnotes", parts.endnotes)],
        ["Comments", section("Comments", parts.comments)],
      ];
      const header = extras[0]?.[1] ?? "";
      const rest = extras.slice(1).map(([, block]) => block);
      text = [header, wordXmlToText(parts.body), ...rest].filter(Boolean).join("\n\n");
      wordSections = extras.filter(([, block]) => block).map(([label]) => label.toLowerCase());
      images = parts.images;
      engine = "docx";
    } else {
      if (looksBinary(bytes)) throw new Error("This looks like a binary file, not text. Word files must end in .docx, PDFs in .pdf; older .doc files are not supported.");
      text = bytes.toString("utf8");
      engine = "utf8";
    }
    const warnings: string[] = [];
    let pages: { count: number; charsPerPage: number[]; withoutText: number[]; littleTextOverGraphics: number[] } | undefined;
    if (pageTexts) {
      const charsPerPage = pageTexts.map((pageText) => pageText.trim().length);
      const withoutText = charsPerPage.flatMap((chars, index) => (chars === 0 ? [index + 1] : []));
      const littleTextOverGraphics = charsPerPage.flatMap((chars, index) =>
        (chars > 0 && chars < LITTLE_TEXT_CHARS && graphicsPerPage?.[index] ? [index + 1] : []));
      pages = { count: pageTexts.length, charsPerPage, withoutText, littleTextOverGraphics };
      if (withoutText.length) {
        warnings.push(`Page${withoutText.length === 1 ? "" : "s"} ${withoutText.join(", ")} ${withoutText.length === 1 ? "has" : "have"} no text layer (a scan or an image). Nothing was read from ${withoutText.length === 1 ? "it" : "them"}; this tool does not do OCR.`);
      }
      if (littleTextOverGraphics.length) {
        const one = littleTextOverGraphics.length === 1;
        const counts = littleTextOverGraphics.map((page) => charsPerPage[page - 1]).join(", ");
        warnings.push(`Page${one ? "" : "s"} ${littleTextOverGraphics.join(", ")} ${one ? "has" : "have"} an image or drawing and only ${counts} character${one && counts === "1" ? "" : "s"} of text (notes or stamps added to a scan, or text turned into outlines, for example). Only that text was read, not what the page shows; this tool does not do OCR.`);
      }
      if (graphicsUnchecked) {
        warnings.push("The PDF was read with the fallback reader, so it could not be checked for pages that are mostly an image or drawing with only a little text. A scan with a few typed words on it would look read.");
      }
    }
    if (images > 0) {
      warnings.push(`The document holds ${images} image${images === 1 ? "" : "s"}. Their content (a scanned signature or approval block, for example) is not read.`);
    }
    const totalChars = text.length;
    if (input.maxChars && totalChars > input.maxChars) {
      text = text.slice(0, input.maxChars);
      warnings.push(`The text was cut at maxChars: ${input.maxChars} of ${totalChars} characters returned.`);
    }
    return {
      path: input.path,
      format,
      text,
      chars: text.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      engine,
      ...(wordSections && wordSections.length ? { parts: wordSections } : {}),
      ...(pages ? { pages } : {}),
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

export const documentOperations: FinanceTool[] = [documentExtractTool];
