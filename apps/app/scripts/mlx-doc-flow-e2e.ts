import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { draftFlowWithLocalModel } from "../src/finance/flows/local-author";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { documentExtractTool } from "../src/finance/operations/document";

const baseUrl = process.env.MLX_BASE_URL || "http://127.0.0.1:18112/v1";
const model = process.env.MLX_MODEL || "mlx-community/Llama-3.2-1B-Instruct-8bit";
const root = mkdtempSync(join(tmpdir(), "yoraito-mlx-docs-"));
const csvPath = join(root, "invoice.csv");
const pdfPath = join(root, "invoice.pdf");
const workbookPath = join(root, "summary.xlsx");
const textPath = join(root, "invoice.txt");
writeFileSync(csvPath, "id,amount\n1,100\n2,200\n");
const pdf = await PDFDocument.create();
const page = pdf.addPage([420, 220]);
page.drawText("Invoice INV-1", { x: 32, y: 170, size: 18, font: await pdf.embedFont(StandardFonts.Helvetica) });
page.drawText("Amount 300", { x: 32, y: 140, size: 14, font: await pdf.embedFont(StandardFonts.Helvetica) });
writeFileSync(pdfPath, await pdf.save());

const registry = createFinanceToolRegistry();
const config = { baseUrl, model, timeoutMs: 180_000, maxTokens: 2_000, maxPromptChars: 24_000 };
let authored: { id: string; steps: string[]; rawChars: number } | null = null;
let authoredRun: { status: string; outputBytes?: number; error?: string } | null = null;
let authorError = "";
const authoredTextPath = join(root, "authored.txt");
try {
  const draft = await draftFlowWithLocalModel({
    description: "Extract UTF-8 text from a document file and write that text to an output file.",
    inputs: ["documentPath", "outputPath"],
    tools: registry,
    config,
  });
  authored = { id: draft.flow.id, steps: draft.flow.steps.map((step) => step.op), rawChars: draft.raw.length };
  const authoredRunResult = await runFlow(draft.flow, { documentPath: csvPath, outputPath: authoredTextPath }, { tools: registry, randomId: () => "mlx-authored" });
  authoredRun = authoredRunResult.status === "ok"
    ? { status: "ok", outputBytes: statSync(authoredTextPath).size }
    : { status: authoredRunResult.status, error: authoredRunResult.error ?? authoredRunResult.paused?.message };
} catch (error) { authorError = error instanceof Error ? error.message : String(error); }

const flow: FlowDefinition = {
  schemaVersion: 1, id: "mlx-doc-flow", name: "MLX document flow", version: 1, createdAt: "2026-11-03T00:00:00.000Z",
  inputSlots: [
    { name: "csvPath", label: "CSV document", required: true },
    { name: "pdfPath", label: "PDF document", required: true },
    { name: "workbookPath", label: "Workbook output", required: true },
    { name: "textPath", label: "PDF text output", required: true },
  ],
  steps: [
    { id: "csv", op: "document.extract", input: { path: "{{inputs.csvPath}}", format: "text" } },
    { id: "table", op: "table.read", needs: ["csv"], input: { content: "{{steps.csv.text}}", headerRow: 0 } },
    { id: "group", op: "table.group", needs: ["table"], input: { table: "{{steps.table}}", by: [], aggregates: [{ column: "amount", op: "sum", as: "total" }] } },
    { id: "workbook", op: "workbook.write", needs: ["group"], input: { path: "{{inputs.workbookPath}}", sheets: [{ name: "Summary", header: true, rows: [["total"], ["{{steps.group.rows.0.total}}"]] }] } },
    { id: "pdf", op: "document.extract", needs: ["csv"], input: { path: "{{inputs.pdfPath}}", format: "pdf" } },
    { id: "text", op: "artifact.write", needs: ["pdf"], input: { path: "{{inputs.textPath}}", content: "{{steps.pdf.text}}" } },
  ],
  outputs: [{ name: "workbook", from: "steps.workbook" }, { name: "text", from: "steps.text" }],
};
const run = await runFlow(flow, { csvPath, pdfPath, workbookPath, textPath }, { tools: registry, randomId: () => "mlx-docs" });
if (run.status !== "ok") throw new Error(run.error || "document flow failed");
const pdfText = await documentExtractTool.run({ path: pdfPath, format: "pdf" }) as { text: string; engine: string };
console.log(JSON.stringify({
  ok: true,
  model,
  authored,
  authoredRun,
  authorError: authorError || null,
  run: { status: run.status, steps: run.manifest?.steps.map((step) => step.op), runHash: run.manifest?.runHash },
  documents: { pdfEngine: pdfText.engine, pdfText: pdfText.text.trim(), csvBytes: statSync(csvPath).size, workbookBytes: statSync(workbookPath).size, textBytes: statSync(textPath).size, text: readFileSync(textPath, "utf8").trim() },
}, null, 2));
rmSync(root, { recursive: true, force: true });
