import { chatLocalModel, type LocalModelConfig } from "../local-model/client";
import { validateNewFlow } from "./runner";
import { flowDefinitionSchema, type FlowDefinition } from "./schema";

const OPERATIONS = `Available operations:
- table.read {content, headerRow?} -> table {headers, rows}
- table.map {table, mapping: {sourceColumn: semanticName}}
- table.filter {table, column, equals?}
- table.dedupe {table, key}
- table.group {table, by: [column], aggregates: [{column, op:"sum"|"count"|"avg", as}]}
- table.to_rows {table} -> rows array
- data.ingest {sources:[{path,table?,label?}], entity?, period?, snapshotId?} -> snapshot + Parquet
- data.snapshot {sourceFiles:[{path,label?}], entity?, period?, snapshotId?} -> immutable snapshot
- data.parquet {snapshotId, file, table} -> Parquet table
- query.duckdb {snapshotId, sql} -> rows with lineage
- data.records {tables:[{table,records,filename?}], entity?, period?} -> snapshot + Parquet
- document.extract {path, format?: "text"|"pdf", maxChars?} -> {text, chars, sha256}
- document.layout {path, pages?} -> words with x positions per line (to write a layout spec)
- document.read_layout {path, spec} -> {data, warnings}: a fixed-layout PDF form read by a layout spec (data, not code)
- document.bill_of_entry {path} -> {billOfEntry: {beNo, beDate, beType, warehouse, invoices, items:[{invoiceSerial, itemSerial, assessableValue, bcd, igst, healthCess, totalDuty}], totals}, warnings} (Indian customs ICEGATE PDF)
- costing.allocate {path, basis?: "value"|"quantity"|{field}, heads:[{id, label, from:"group"|"pool"|"sum", of?, costed?, inLines?}], sources?:[{id, label, amounts, allocatedBefore?}], documents:[{name, shares?:[{source, of, amount}], pools?:[{head, parts:[{label, amount} or {label, source, head}]}], groups?:[{key, quantity?, amounts}], lines:[{group?, quantity, unitPrice?, fields?}], checks?}]} -> per-line costs, formula workbook, checks, issues (any cost allocation; rules are data)
- costing.ex_bond_register {path, title?, inBonds:[{beNo, assessableValue, cha, freight, misc, allocatedBefore?}], exBonds:[{billOfEntryPath or billOfEntry, chaFee, dutyInvoiceAmount?, lines:[{itemCode or invoiceSerial+itemSerial, invoiceNo?, batch, quantity, unitPrice?, po?}]}]} -> landed cost per batch, .xlsx with formulas and a Checks sheet, issues
- data.inspect {snapshotId} -> manifest
- data.contract {snapshotId, table, columns:[{name,type?}], allowExtraColumns?} -> schema gate
- workbook.write {path, sheets:[{name, header?: boolean, rows}]} (a cell may be {formula:"SUM(B2:B9)", value?}; text is never a formula)
- workbook.template {templatePath, path, cells:[{sheet, cell, value?, formula?, source?}]}
- check.equals {label, actual, expected, tolerance?}
- check.trial_balance {report: <data of a finance.quickbooks.trial_balance step>, label?, tolerance?} -> fails unless debits equal credits
- artifact.write {path, content, encoding?: "utf8"|"base64"}
- report.pack {path, title, items, cells, lineage?, evidence?}
- report.statements {path (.xlsx or .pdf), format?: "xlsx"|"pdf", title, entity, period, basis?, preparedBy?, statements:[{title, columns:[text], rows:[{label, values:[number], style?:"normal"|"heading"|"subtotal"|"total", indent?}]} or {title?, quickbooks: <data of a finance.quickbooks report step>, sheetName?}]} -> formatted Excel pack (default) or PDF
Use only these operations. A flow is data; do not invent client-specific operation names.`;

const SYSTEM = `You draft Yoraito finance flows. Return ONLY one JSON object, no markdown.
Schema: {"schemaVersion":1,"id":"slug","name":"name","version":1,"createdAt":"ISO date","inputSlots":[{"name":"snake_case","label":"Human label","required":true}],"steps":[{"id":"snake_case","op":"operation","needs":["prior step id"],"input":{}}],"outputs":[{"name":"name","from":"steps.stepId"}]}
${OPERATIONS}
Rules:
- Inputs are referenced as {{inputs.name}}.
- Every input slot must be used by at least one step.
- Prior step values are referenced as {{steps.id}} or {{steps.id.field}}.
Example document flow: {"schemaVersion":1,"id":"doc","name":"Doc","version":1,"createdAt":"2026-01-01T00:00:00.000Z","inputSlots":[{"name":"documentPath","label":"Document","required":true},{"name":"outputPath","label":"Output","required":true}],"steps":[{"id":"extract","op":"document.extract","input":{"path":"{{inputs.documentPath}}"}},{"id":"write","op":"artifact.write","needs":["extract"],"input":{"path":"{{inputs.outputPath}}","content":"{{steps.extract.text}}"}}],"outputs":[{"name":"output","from":"steps.write"}]}
- "needs" contains only earlier step ids, never input names.
- Browser downloads appear as downloads; pass them directly to data.ingest.
- Prefer data.ingest -> data.contract -> query.duckdb for downloaded files and exports.
- A flow that loads files must contain a data.contract step for each table, listing the column names the later steps use. Leave out "type" unless it is stable from month to month.
- Name the heading row (headerRow as a number) and the sheet you found when you looked at the file; never put "auto" in a flow.
- Use table.read only for pasted table content, not live files.
- Use deterministic operations only; never put literal calculated numbers in workbook rows.
- Use only the exact enum values shown above; omit optional format for plain text.
- Refer to exact output fields: document.extract text is steps.<id>.text, not .content.
- Every workbook output must trace to a prior step or input.
- Keep flows small: 2-6 steps.`;

export async function draftFlowWithLocalModel(
  input: { description: string; config: LocalModelConfig; inputs?: string[]; tools: { get(name: string): unknown } },
  fetchImpl: typeof fetch = fetch,
): Promise<{ flow: FlowDefinition; raw: string }> {
  const reply = await chatLocalModel({
    ...input.config,
    thinking: "off",
    timeoutMs: input.config.timeoutMs ?? 180_000,
    maxTokens: input.config.maxTokens ?? 2_000,
  }, [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: `Draft a flow for this finance task. Available inputs: ${(input.inputs ?? []).join(", ") || "infer them"}.\n\nTask: ${input.description}`,
    },
  ], fetchImpl);
  if (process.env.YORAITO_DEBUG_LOCAL_AUTHOR === "1") console.error(reply.content.slice(0, 8_000));
  const match = /\{[\s\S]*\}/.exec(reply.content);
  if (!match) throw new Error("The local model did not return JSON.");
  let value: unknown;
  try { value = JSON.parse(match[0]); } catch { throw new Error("The local model returned invalid JSON."); }
  const parsed = flowDefinitionSchema.safeParse(value);
  if (!parsed.success) throw new Error(`The local model flow is invalid: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
  const knownSteps = new Set<string>();
  const flow = {
    ...parsed.data,
    createdAt: parsed.data.createdAt || new Date().toISOString(),
    steps: parsed.data.steps.map((step) => {
      const sanitized = { ...step, ...(step.needs ? { needs: step.needs.filter((need) => knownSteps.has(need)) } : {}) };
      knownSteps.add(step.id);
      return sanitized;
    }),
  };
  const errors = validateNewFlow(flow, input.tools as Parameters<typeof validateNewFlow>[1]);
  if (errors.length) throw new Error(`The local model flow failed validation: ${errors.join("; ")}`);
  return { flow, raw: reply.content };
}
