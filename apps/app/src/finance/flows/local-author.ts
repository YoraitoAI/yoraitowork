import { chatLocalModel, type LocalModelConfig } from "../local-model/client";
import { validateFlowDefinition } from "./runner";
import { flowDefinitionSchema, type FlowDefinition } from "./schema";

const OPERATIONS = `Available operations:
- table.read {content, headerRow?} -> table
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
- data.inspect {snapshotId} -> manifest
- data.contract {snapshotId, table, columns:[{name,type?}], allowExtraColumns?} -> schema gate
- workbook.write {path, sheets:[{name, header?, rows}]} 
- workbook.template {templatePath, path, cells:[{sheet, cell, value?, formula?, source?}]}
- check.equals {label, actual, expected, tolerance?}
- artifact.write {path, content, encoding?}
- report.pack {path, title, items, cells, lineage?, evidence?}
Use only these operations. A flow is data; do not invent client-specific operation names.`;

const SYSTEM = `You draft Yoraito finance flows. Return ONLY one JSON object, no markdown.
Schema: {"schemaVersion":1,"id":"slug","name":"name","version":1,"createdAt":"ISO date","inputSlots":[{"name":"snake_case","label":"Human label","required":true}],"steps":[{"id":"snake_case","op":"operation","needs":["prior step id"],"input":{}}],"outputs":[{"name":"name","from":"steps.stepId"}]}
${OPERATIONS}
Rules:
- Inputs are referenced as {{inputs.name}}.
- Prior step values are referenced as {{steps.id}} or {{steps.id.field}}.
- "needs" contains only earlier step ids, never input names.
- Browser downloads appear as downloads; pass them directly to data.ingest.
- Prefer data.ingest -> data.contract -> query.duckdb for downloaded files and exports.
- Use table.read only for pasted table content, not live files.
- Use deterministic operations only; never put literal calculated numbers in workbook rows.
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
  const errors = validateFlowDefinition(flow, input.tools as Parameters<typeof validateFlowDefinition>[1]);
  if (errors.length) throw new Error(`The local model flow failed validation: ${errors.join("; ")}`);
  return { flow, raw: reply.content };
}
