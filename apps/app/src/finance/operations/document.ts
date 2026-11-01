import { z } from "zod";

import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const MAX_BYTES = 5 * 1024 * 1024;

export const documentExtractTool = defineFinanceTool({
  name: "document.extract",
  title: "Extract document text",
  description: "Extract bounded text from UTF-8/text documents or PDFs using the local pdftotext binary. Fails explicitly when a PDF engine is unavailable.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({
    path: z.string().min(1),
    format: z.enum(["text", "pdf"]).optional(),
    maxChars: z.number().int().positive().max(2_000_000).optional(),
  }),
  outputSchema: z.object({
    path: z.string(),
    format: z.enum(["text", "pdf"]),
    text: z.string(),
    chars: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    engine: z.string(),
  }),
  async run(input) {
    const { readFile, stat } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    const size = (await stat(input.path)).size;
    if (size > MAX_BYTES) throw new Error(`Document is ${size} bytes; the limit is ${MAX_BYTES}.`);
    const bytes = await readFile(input.path);
    const format = input.format ?? (input.path.toLowerCase().endsWith(".pdf") ? "pdf" : "text");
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
    } else {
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
