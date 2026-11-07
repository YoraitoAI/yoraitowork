import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const MAX_BYTES = 5 * 1024 * 1024;
// A Word file is mostly screenshots; only word/document.xml is read, so it may be much larger than a text file.
const MAX_DOCX_BYTES = 100 * 1024 * 1024;

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Turn the body XML of a Word document into plain text: one line per paragraph, tabs kept, tables flattened row by row. */
export function wordXmlToText(xml: string): string {
  return xml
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

export async function readWordBodyXml(bytes: Uint8Array): Promise<string> {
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
    if (name === "word/document.xml") {
      if (uncompressedSize > MAX_DOCX_XML_BYTES) throw new Error(`the document text is ${uncompressedSize} bytes; the limit is ${MAX_DOCX_XML_BYTES}.`);
      if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("the ZIP entry header is damaged.");
      const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
      const raw = bytes.subarray(dataStart, dataStart + compressedSize);
      if (dataStart + compressedSize > bytes.byteLength) throw new Error("the ZIP entry is truncated.");
      if (method === 0) return new TextDecoder().decode(raw);
      if (method !== 8) throw new Error(`unsupported ZIP compression method ${method}.`);
      try {
        return new TextDecoder().decode(inflateRawSync(raw, { maxOutputLength: MAX_DOCX_XML_BYTES }));
      } catch (error) {
        throw new Error(error instanceof RangeError ? `the document text exceeds ${MAX_DOCX_XML_BYTES} bytes.` : `the document text could not be decompressed (${error instanceof Error ? error.message : String(error)}).`);
      }
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error("it has no word/document.xml.");
}

/** A text file has no NUL bytes in its first 8 KB; a Word/Excel/zip/image file does. */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  for (const byte of head) if (byte === 0) return true;
  return false;
}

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
    if (format === "pdf") {
      try {
        const { PDFiumLibrary } = await import("@hyzyla/pdfium");
        const { existsSync } = await import("node:fs");
        const { readFile } = await import("node:fs/promises");
        const { fileURLToPath } = await import("node:url");
        const localWasm = fileURLToPath(new URL("./pdfium.wasm", import.meta.url));
        const library = await PDFiumLibrary.init(
          existsSync(localWasm)
            ? { wasmBinary: (await readFile(localWasm)).buffer.slice(0) }
            : undefined,
        );
        const document = await library.loadDocument(bytes);
        try {
          text = [...document.pages()].map((page) => page.getText()).join("\n");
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
        engine = "pdftotext";
      }
    } else if (format === "docx") {
      let xml: string;
      try {
        xml = await readWordBodyXml(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      } catch (error) {
        throw new Error(`Not a readable Word (.docx) file: ${error instanceof Error ? error.message : String(error)}`);
      }
      text = wordXmlToText(xml);
      engine = "docx";
    } else {
      if (looksBinary(bytes)) throw new Error("This looks like a binary file, not text. Word files must end in .docx, PDFs in .pdf; older .doc files are not supported.");
      text = bytes.toString("utf8");
      engine = "utf8";
    }
    if (input.maxChars && text.length > input.maxChars) text = text.slice(0, input.maxChars);
    return {
      path: input.path,
      format,
      text,
      chars: text.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      engine,
    };
  },
});

export const documentOperations: FinanceTool[] = [documentExtractTool];
