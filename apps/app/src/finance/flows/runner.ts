import { canonicalJson, sha256 } from "../hash";
import type { FinanceTool } from "../tools/registry";
import {
  flowDefinitionSchema,
  type FlowDefinition,
  type FlowException,
  type FlowInputs,
  type FlowApproval,
  type FlowRunManifest,
  type FlowRunResult,
  type FlowRunState,
  type FlowStep,
  type FlowStepReceipt,
} from "./schema";
import type { FlowApprovalStore } from "./approvals";
import type { FlowLedger } from "./ledger";
import { actorFromEnv, type ActorStamp } from "../actor";
import type { FlowReplayStore } from "./replay";
import type { FlowRunStateStore, FlowRunStore } from "./store";

type ToolLookup = {
  get(name: string): (Pick<FinanceTool, "sideEffect"> & Partial<Pick<FinanceTool, "inputSchema">>) | undefined;
  call(name: string, input: unknown): Promise<unknown>;
};

// ---- What the replay cache must notice besides a step's input ------------------------------------------------------
//
// A step is replayed when its input is the same as before. Its input names files by path, so a client who saves next
// month's (or a corrected) file over the same path would get last time's result. The cache key therefore also holds
// each named file's size and modified time, and a folder's files one level down. And a cached step that wrote files
// (path + sha256 in its output) is replayed only while those files are still there, unchanged.

function absolutePath(value: string): boolean {
  return value.length < 1024 && !/[\r\n]/.test(value) && (/^[A-Za-z]:[\\/]/.test(value) || /^\/[^/\s]/.test(value) || value.startsWith("\\\\"));
}

function namedPaths(value: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (depth > 8 || out.size >= 200) return out;
  if (typeof value === "string") {
    if (absolutePath(value)) out.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value.slice(0, 2000)) namedPaths(item, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) namedPaths(item, out, depth + 1);
  }
  return out;
}

/** Size and modified time of each file a step's input names (a folder: its files one level down). */
async function fileFingerprints(input: unknown): Promise<Array<[string, number, number]>> {
  const paths = [...namedPaths(input)];
  if (paths.length === 0) return [];
  const { readdir, stat } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const out: Array<[string, number, number]> = [];
  for (const path of paths.sort()) {
    const info = await stat(path).catch(() => null);
    if (!info) continue;
    if (info.isFile()) {
      out.push([path, info.size, info.mtimeMs]);
    } else if (info.isDirectory()) {
      const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
      for (const entry of entries.filter((e) => e.isFile()).map((e) => e.name).sort().slice(0, 500)) {
        const file = await stat(join(path, entry)).catch(() => null);
        if (file) out.push([join(path, entry), file.size, file.mtimeMs]);
      }
    }
  }
  return out;
}

/** Whether every file a cached output says it wrote (an object with path and sha256) is still there, unchanged. */
async function writtenFilesIntact(output: unknown): Promise<boolean> {
  const written: Array<{ path: string; sha256: string }> = [];
  const walk = (value: unknown, depth: number) => {
    if (depth > 8 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const item of value.slice(0, 2000)) walk(item, depth + 1); return; }
    const record = value as Record<string, unknown>;
    if (typeof record.path === "string" && typeof record.sha256 === "string" && /^[a-f0-9]{64}$/.test(record.sha256)
        && absolutePath(record.path)) {
      written.push({ path: record.path, sha256: record.sha256 });
    }
    for (const item of Object.values(record)) walk(item, depth + 1);
  };
  walk(output, 0);
  if (written.length === 0) return true;
  const { readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  for (const file of written) {
    const bytes = await readFile(file.path).catch(() => null);
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== file.sha256) return false;
  }
  return true;
}

function getPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (typeof current !== "object" || current === null) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function resolveString(template: string, inputs: FlowInputs, steps: Map<string, unknown>): unknown {
  const exact = /^\{\{([^}]+)\}\}$/.exec(template);
  if (exact) {
    const ref = exact[1]!.trim();
    const stepRef = ref.startsWith("steps.") ? ref.slice("steps.".length) : ref;
    const inputRef = stepRef.startsWith("inputs.") ? stepRef.slice("inputs.".length) : stepRef;
    if (steps.has(stepRef)) return steps.get(stepRef);
    const [head, ...rest] = inputRef.split(".");
    if (head && head !== "__shape" && head in inputs) {
      return rest.length === 0 ? inputs[head] : getPath(inputs[head], rest.join("."));
    }
    if (head && steps.has(head)) return getPath(steps.get(head), rest.join("."));
    return undefined;
  }
  return template.replace(/\{\{([^}]+)\}\}/g, (_match, raw: string) => {
    const original = raw.trim();
    const stepRef = original.startsWith("steps.") ? original.slice("steps.".length) : original;
    const ref = stepRef.startsWith("inputs.") ? stepRef.slice("inputs.".length) : stepRef;
    const [head, ...rest] = ref.split(".");
    const fromInput = head && head in inputs ? (rest.length ? getPath(inputs[head], rest.join(".")) : inputs[head]) : undefined;
    const fromStep = head && steps.has(head) ? (rest.length ? getPath(steps.get(head), rest.join(".")) : steps.get(head)) : undefined;
    const value = fromInput ?? fromStep;
    return value === undefined || value === null ? "" : typeof value === "object" ? canonicalJson(value) : String(value);
  });
}

function resolveValue(value: unknown, inputs: FlowInputs, steps: Map<string, unknown>): unknown {
  if (typeof value === "string") return resolveString(value, inputs, steps);
  if (Array.isArray(value)) return value.map((entry) => resolveValue(entry, inputs, steps));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolveValue(entry, inputs, steps)]));
  }
  return value;
}

function stepRefs(value: unknown): string[] {
  const refs: string[] = [];
  const visit = (entry: unknown) => {
    if (typeof entry === "string") {
      for (const match of entry.matchAll(/\{\{([^}]+)\}\}/g)) refs.push(match[1]!.trim());
    } else if (Array.isArray(entry)) entry.forEach(visit);
    else if (entry && typeof entry === "object") Object.values(entry).forEach(visit);
  };
  visit(value);
  return refs;
}

export async function hashFlow(flow: FlowDefinition): Promise<string> {
  const { frozenHash: _ignored, ...body } = flow;
  return sha256(body);
}

export function topologicalOrder(steps: FlowStep[]): { order: string[]; errors: string[] } {
  const ids = new Set(steps.map((step) => step.id));
  const errors: string[] = [];
  const dependencies = new Map<string, string[]>();
  for (const step of steps) {
    for (const need of step.needs ?? []) {
      if (!ids.has(need)) errors.push(`${step.id}: unknown dependency: ${need}`);
      if (need === step.id) errors.push(`${step.id}: cannot depend on itself`);
    }
    dependencies.set(step.id, [...(step.needs ?? [])]);
  }
  const order: string[] = [];
  const remaining = new Set(ids);
  while (remaining.size) {
    const ready = steps.filter((step) => remaining.has(step.id) && dependencies.get(step.id)!.every((need) => !remaining.has(need)));
    if (!ready.length) {
      errors.push(`Cycle detected among: ${[...remaining].join(", ")}`);
      break;
    }
    for (const step of ready) {
      order.push(step.id);
      remaining.delete(step.id);
    }
  }
  return { order, errors };
}

/** True when a step's input asks an operation to detect the heading row ("auto") instead of naming it. */
function usesGuessedHeader(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(usesGuessedHeader);
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([key, entry]) => (key === "headerRow" && entry === "auto") || usesGuessedHeader(entry));
}

/** True when a value at this path (or one that contains it) is a template such as {{steps.load.snapshotId}}: it is filled in when the flow runs, so it cannot be checked now. */
function isFilledInWhenRun(input: unknown, path: ReadonlyArray<PropertyKey>): boolean {
  let current: unknown = input;
  for (const key of path) {
    if (typeof current === "string" && current.includes("{{")) return true;
    if (current === null || typeof current !== "object") return false;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return typeof current === "string" && current.includes("{{");
}

/** Every [key, string value] pair anywhere inside a step input, so a rule can look at one field wherever it is nested. */
function stringFields(value: unknown, out: Array<[string, string]> = [], key = ""): Array<[string, string]> {
  if (typeof value === "string") out.push([key, value]);
  else if (Array.isArray(value)) for (const entry of value) stringFields(entry, out, key);
  else if (value !== null && typeof value === "object") for (const [k, entry] of Object.entries(value)) stringFields(entry, out, k);
  return out;
}

// A year and month written into a name: 2026_09, 2026-09, 202609.
const PERIOD_IN_NAME = /(?:^|[^0-9])(?:19|20)\d{2}[_-]?(?:0[1-9]|1[0-2])(?:$|[^0-9])/;
// The same thing as a table name written inside SQL, such as bank_2026_09. Dates in quotes are not table names.
const PERIOD_TABLE_IN_SQL = /\b[A-Za-z][A-Za-z0-9]*_(?:19|20)\d{2}_?(?:0[1-9]|1[0-2])\b/;

export function validateFlowDefinition(flow: FlowDefinition, tools: Pick<ToolLookup, "get">): string[] {
  const parsed = flowDefinitionSchema.safeParse(flow);
  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  const errors: string[] = [];
  const known = new Set(parsed.data.inputSlots.map((slot) => slot.name));
  const seen = new Set<string>();
  for (const step of parsed.data.steps) {
    if (seen.has(step.id)) errors.push(`Duplicate step id: ${step.id}`);
    seen.add(step.id);
    const tool = tools.get(step.op);
    if (!tool) errors.push(`Unknown operation: ${step.op}`);
    if (tool?.sideEffect === "write" && !step.approval) errors.push(`${step.id}: write operations require an approval gate`);
  }
  const topology = topologicalOrder(parsed.data.steps as FlowStep[]);
  errors.push(...topology.errors);
  const orderIndex = new Map(topology.order.map((id, index) => [id, index]));
  for (const step of parsed.data.steps) {
    for (const ref of stepRefs(step.input)) {
      const stepRef = ref.startsWith("steps.") ? ref.slice("steps.".length) : ref;
      const normalized = stepRef.startsWith("inputs.") ? stepRef.slice("inputs.".length) : stepRef;
      const [head] = normalized.split(".");
      if (!head || head === "__shape") continue;
      if (known.has(head)) continue;
      if (!seen.has(head)) {
        errors.push(`${step.id}: unknown input or step: ${ref}`);
        continue;
      }
      if ((orderIndex.get(head) ?? -1) >= (orderIndex.get(step.id) ?? -1)) {
        errors.push(`${step.id}: reference must resolve to an earlier step: ${ref}`);
      }
    }
  }
  for (const output of parsed.data.outputs ?? []) {
    const [head, ...rest] = output.from.split(".");
    if (!head || head !== "steps" || !rest[0] || !seen.has(rest[0])) {
      errors.push(`output ${output.name}: from must reference a step, got ${output.from}`);
    }
  }
  return errors;
}

/**
 * Validation for a flow that is being written, repaired or captured. On top of the structural checks every flow
 * passes, a new flow must name the heading row it reads (no "auto") and must check the shape of the files it loads
 * (a data.contract step). Flows that were frozen earlier are not held to
 * this when they run, so nothing already saved stops working; they are held to it when they are next rewritten.
 */
export function validateNewFlow(flow: FlowDefinition, tools: Pick<ToolLookup, "get">): string[] {
  const errors = validateFlowDefinition(flow, tools);
  const parsed = flowDefinitionSchema.safeParse(flow);
  if (!parsed.success) return errors;
  for (const step of parsed.data.steps) {
    if (usesGuessedHeader(step.input)) {
      errors.push(`${step.id}: headerRow "auto" is a guess made on one file. Inspect the file and use the row number you found, so the flow reads every month the same way.`);
    }
  }
  // A table loaded without a name takes its name from the file, and the file's name changes every period. Later steps
  // that read the table by name would then work for the month they were written in and fail the month after.
  for (const step of parsed.data.steps) {
    if (step.op !== "data.ingest") continue;
    const sources = step.input.sources;
    if (!Array.isArray(sources)) continue;
    sources.forEach((source, index) => {
      if (source === null || typeof source !== "object" || Array.isArray(source)) return;
      const named = Object.entries(source).some(([key, value]) => key === "table" && typeof value === "string" && value.trim() !== "");
      if (!named) {
        errors.push(`${step.id} (data.ingest): sources.${index} has no table name, so the table would be named after the file, and that changes every period. Add "table" with a neutral name, for example "bank_statement", and use that name in the steps that read it.`);
      }
    });
  }
  // An explicit, recorded exception excuses one of three rules on one step, and nothing else.
  const exceptions = parsed.data.exceptions ?? [];
  const stepIds = new Set(parsed.data.steps.map((step) => step.id));
  const usedExceptions = new Set<number>();
  const excused = (rule: FlowException["rule"], stepId: string): boolean => {
    let found = false;
    exceptions.forEach((exception, index) => {
      if (exception.rule !== rule || exception.stepId !== stepId) return;
      usedExceptions.add(index);
      found = true;
    });
    return found;
  };
  const seenExceptions = new Set<string>();
  exceptions.forEach((exception) => {
    const key = `${exception.rule} ${exception.stepId}`;
    if (seenExceptions.has(key)) {
      errors.push(`exceptions: "${exception.rule}" on step ${exception.stepId} is listed more than once. Keep one entry for it.`);
    }
    seenExceptions.add(key);
    if (!stepIds.has(exception.stepId)) {
      errors.push(`exceptions: "${exception.rule}" names step "${exception.stepId}", which is not a step of this flow. Use the id of the step the exception is for, or remove the entry.`);
    }
  });
  for (const step of parsed.data.steps) {
    for (const [key, value] of stringFields(step.input)) {
      if (key === "snapshotId" && !value.includes("{{") && !excused("snapshot_literal", step.id)) {
        errors.push(`${step.id}: snapshotId "${value}" is written into the flow. A snapshot is created fresh every time the flow runs, so a fixed one would read last month. Use the id the loading step returns, for example {{steps.<loadStepId>.snapshotId}}.`);
      }
      if (key === "table" && !value.includes("{{") && PERIOD_IN_NAME.test(value) && !excused("period_in_table_name", step.id)) {
        errors.push(`${step.id}: table name "${value}" has a year and month in it. A flow repeats every period, so give the table a neutral name such as bank_statement or ledger and take the period from an input.`);
      }
      if (key === "sql" && PERIOD_TABLE_IN_SQL.test(value) && !excused("period_in_sql", step.id)) {
        errors.push(`${step.id}: the SQL names a table with a year and month in it (${value.match(PERIOD_TABLE_IN_SQL)?.[0]}). A flow repeats every period, so load the files under neutral table names and use those in the SQL.`);
      }
    }
  }
  exceptions.forEach((exception, index) => {
    if (usedExceptions.has(index) || !stepIds.has(exception.stepId)) return;
    errors.push(`exceptions: "${exception.rule}" on step ${exception.stepId} excuses nothing, because that step does not break this rule. Remove the entry.`);
  });
  // A step whose input is the wrong shape would stop the run the first time it is used. Say so now, with the
  // operation's own message, instead of when the next month's files are loaded.
  for (const step of parsed.data.steps) {
    const schema = tools.get(step.op)?.inputSchema;
    if (!schema) continue;
    const checked = schema.safeParse(step.input);
    if (checked.success) continue;
    for (const issue of checked.error.issues) {
      if (isFilledInWhenRun(step.input, issue.path)) continue;
      const where = issue.path.length ? issue.path.join(".") : "input";
      errors.push(`${step.id} (${step.op}): ${where}: ${issue.message}. This step would fail when the flow runs, so fix its input.`);
    }
  }
  // A frozen flow repeats what the agent worked out on one month's file. If next month's file has a different
  // shape, the run must stop and say so; a flow that loads files and never checks their columns would go on and
  // produce wrong numbers.
  const loadsFiles = parsed.data.steps.some((step) => step.op === "data.ingest" || step.op === "data.parquet");
  if (loadsFiles && !parsed.data.steps.some((step) => step.op === "data.contract")) {
    errors.push("This flow loads files into tables (data.ingest or data.parquet) but never checks their shape. Add a data.contract step for each table, so a file with different columns next time stops the run instead of producing wrong numbers. List the column names the later steps rely on, for example {\"op\":\"data.contract\",\"input\":{\"snapshotId\":\"{{steps.load.snapshotId}}\",\"table\":\"<table>\",\"columns\":[{\"name\":\"<column>\"}]}}. Leave out type unless it is stable from month to month: a column that is whole numbers one month and decimals the next would otherwise stop the run for no real reason.");
  }
  return errors;
}

/** Letters, digits, spaces and a few marks: a name that is safe as a folder name on every system. */
function folderName(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Flow";
}

/**
 * The folder a run saves its results in when its "output" slot is left empty:
 * <results root>/<client>/<flow name>/<date and time>. The root is YORAITO_RESULTS_DIR, else
 * "YoraitoWork results" in the person's Documents folder; the client is YORAITO_CLIENT_NAME when the app sets one.
 */
export async function resultsFolderFor(flow: Pick<FlowDefinition, "name">, at: Date, environment: Record<string, string | undefined> = process.env): Promise<string> {
  const { join } = await import("node:path");
  const { homedir } = await import("node:os");
  const root = environment.YORAITO_RESULTS_DIR?.trim() || join(homedir(), "Documents", "YoraitoWork results");
  const client = environment.YORAITO_CLIENT_NAME?.trim();
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}-${pad(at.getMinutes())}-${pad(at.getSeconds())}`;
  return join(root, ...(client ? [folderName(client)] : []), folderName(flow.name), stamp);
}

/** The inputs with a new results folder (created) for each "output" slot the person left empty. */
async function withResultsFolders(flow: FlowDefinition, inputs: FlowInputs, at: Date): Promise<FlowInputs> {
  const empty = flow.inputSlots.filter((slot) => slot.kind === "output" && (inputs[slot.name] === undefined || inputs[slot.name] === null || inputs[slot.name] === ""));
  if (!empty.length) return inputs;
  const folder = await resultsFolderFor(flow, at);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(folder, { recursive: true });
  return { ...inputs, ...Object.fromEntries(empty.map((slot) => [slot.name, folder])) };
}

function requiredInputs(flow: FlowDefinition, inputs: FlowInputs): string[] {
  return flow.inputSlots
    .filter((slot) => slot.required !== false)
    .filter((slot) => {
      const value = inputs[slot.name];
      return value === undefined || value === null || value === "";
    })
    .map((slot) => slot.name);
}

function shapeDrift(flow: FlowDefinition, inputs: FlowInputs): { expected: string[]; actual: string[]; slot: string } | null {
  const shapes = inputs.__shape;
  if (!shapes || typeof shapes !== "object" || Array.isArray(shapes)) return null;
  for (const slot of flow.inputSlots) {
    if (!slot.shape?.length) continue;
    const actual = (shapes as Record<string, string[]>)[slot.name];
    if (!actual) continue;
    const expected = [...slot.shape].sort();
    const normalized = [...actual].sort();
    if (canonicalJson(expected) !== canonicalJson(normalized)) {
      return { slot: slot.name, expected, actual: normalized };
    }
  }
  return null;
}

function collectNumbers(value: unknown, target: Set<number>): void {
  if (typeof value === "number" && Number.isFinite(value)) target.add(value);
  else if (Array.isArray(value)) value.forEach((entry) => collectNumbers(entry, target));
  else if (value && typeof value === "object") Object.values(value).forEach((entry) => collectNumbers(entry, target));
}

function assertBoundNumbers(input: unknown, allowed: Set<number>): void {
  const visit = (value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      if (!allowed.has(value)) throw new Error(`Unbound numeric value in workbook output: ${value}`);
      return;
    }
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(input);
}

function outputValue(flow: FlowDefinition, steps: Map<string, unknown>): Record<string, unknown> {
  if (!flow.outputs?.length) return Object.fromEntries(steps);
  return Object.fromEntries(flow.outputs.map((output) => {
    const [, stepId, ...rest] = output.from.split(".");
    return [output.name, rest.length ? getPath(steps.get(stepId ?? ""), rest.join(".")) : steps.get(stepId ?? "")];
  }));
}

export async function runFlow(
  flow: FlowDefinition,
  inputs: FlowInputs,
  options: {
    tools: ToolLookup;
    runStore?: FlowRunStore;
    stateStore?: FlowRunStateStore;
    approvals?: FlowApprovalStore;
    ledger?: FlowLedger;
    replay?: FlowReplayStore;
    now?: () => Date;
    randomId?: () => string;
    resume?: { state: FlowRunState; approval: FlowApproval };
    /** Who is running the flow, recorded on every ledger event. Defaults to the actor in the environment. */
    actor?: ActorStamp | null;
  },
): Promise<FlowRunResult> {
  const actor = options.actor === undefined ? actorFromEnv() : options.actor;
  const now = options.now ?? (() => new Date());
  const flowHash = await hashFlow(flow);

  if (flow.frozenHash && flow.frozenHash !== flowHash) {
    return {
      status: "paused",
      manifest: null,
      paused: {
        reason: "frozen_hash_mismatch",
        message: "The flow changed after it was frozen. Review the new version before running.",
      },
    };
  }

  const validation = validateFlowDefinition(flow, options.tools);
  if (validation.length) return { status: "failed", manifest: null, error: validation.join("\n") };

  let state: FlowRunState;
  let steps: Map<string, unknown>;
  let receipts: FlowStepReceipt[];
  let startIndex: number;
  let approvedStep: { stepId: string; approvalId: string; payloadHash: string } | null = null;

  if (options.resume) {
    state = structuredClone(options.resume.state);
    if (state.flowHash !== flowHash || state.flow.id !== flow.id || state.flow.version !== flow.version) {
      return { status: "failed", manifest: null, error: "The flow changed after this run was paused." };
    }
    if (!state.pending) return { status: "failed", manifest: null, error: "The paused run has no pending approval." };
    const approval = options.resume.approval;
    if (approval.status !== "approved" || approval.id !== state.pending.approvalId || approval.runId !== state.runId) {
      return { status: "failed", manifest: null, error: "The approval does not match this paused run." };
    }
    if (approval.payloadHash !== state.pending.payloadHash) {
      return { status: "failed", manifest: null, error: "The approved payload does not match the paused step." };
    }
    steps = new Map(Object.entries(state.steps));
    receipts = [...state.receipts];
    startIndex = state.nextIndex;
    state.order = state.order ?? topologicalOrder(state.flow.steps as FlowStep[]).order;
    approvedStep = { ...state.pending };
  } else {
    inputs = await withResultsFolders(flow, inputs, now());
    const missing = requiredInputs(flow, inputs);
    if (missing.length) {
      return {
        status: "paused",
        manifest: null,
        paused: { reason: "missing_input", message: `Missing required input: ${missing.join(", ")}.` },
      };
    }
    const drift = shapeDrift(flow, inputs);
    if (drift) {
      return {
        status: "paused",
        manifest: null,
        paused: {
          reason: "shape_drift",
          message: `Input shape changed for ${drift.slot}. Confirm the new mapping before running.`,
          expected: drift.expected,
          actual: drift.actual,
        },
      };
    }
    const inputShape = Object.fromEntries(flow.inputSlots.map((slot) => {
      const actual = inputs.__shape;
      const shape = actual && typeof actual === "object" && !Array.isArray(actual)
        ? (actual as Record<string, string[]>)[slot.name] ?? slot.shape ?? []
        : slot.shape ?? [];
      return [slot.name, shape];
    }));
    const topology = topologicalOrder(flow.steps as FlowStep[]);
    if (topology.errors.length) return { status: "failed", manifest: null, error: topology.errors.join("\n") };
    state = {
      schemaVersion: 1,
      runId: `run_${options.randomId?.() ?? crypto.randomUUID()}`,
      flow,
      inputs,
      flowHash,
      inputHash: await sha256({ inputs, shape: inputShape }),
      inputShape,
      startedAt: now().toISOString(),
      order: topology.order,
      nextIndex: 0,
      steps: {},
      receipts: [],
    };
    steps = new Map();
    receipts = [];
    startIndex = 0;
  }

  if (options.resume) {
    await options.ledger?.append({ actor, runId: state.runId, type: "run.resumed", data: { approvalId: options.resume.approval.id } });
  } else {
    await options.ledger?.append({ actor, runId: state.runId, type: "run.started", data: { flowId: flow.id, flowVersion: flow.version, flowHash: state.flowHash, inputHash: state.inputHash, exceptions: flow.exceptions ?? [] } });
  }
  const order = state.order ?? topologicalOrder(flow.steps as FlowStep[]).order;
  for (let index = startIndex; index < order.length; index += 1) {
    const step = flow.steps.find((candidate) => candidate.id === order[index]) as FlowStep | undefined;
    if (!step) return { status: "failed", manifest: null, error: `Flow step disappeared: ${order[index]}` };
    const tool = options.tools.get(step.op);
    if (!tool) {
      return { status: "failed", manifest: null, error: `Unknown operation: ${step.op}` };
    }
    const stepStartedAt = now().toISOString();
    const input = resolveValue(step.input, inputs, steps);
    const stepInputHash = await sha256(input);
    const cacheable = !step.approval && tool.sideEffect !== "write" && tool.sideEffect !== "propose" && tool.sideEffect !== "network";
    const files = cacheable && options.replay ? await fileFingerprints(input) : [];
    const cacheKey = cacheable
      ? await sha256({ flowHash: state.flowHash, stepId: step.id, op: step.op, inputHash: stepInputHash, ...(files.length ? { files } : {}) })
      : "";
    if (cacheable && options.replay) {
      const cached = await options.replay.get(cacheKey);
      if (cached && await writtenFilesIntact(cached.output)) {
        steps.set(step.id, cached.output);
        receipts.push({ ...cached, mode: "cached", startedAt: stepStartedAt, finishedAt: now().toISOString() });
        state.nextIndex = index + 1;
        state.steps = Object.fromEntries(steps);
        state.receipts = receipts;
        await options.stateStore?.save(state);
        await options.ledger?.append({ actor, runId: state.runId, type: "step.cached", data: { stepId: step.id, op: step.op, outputHash: cached.outputHash } });
        continue;
      }
    }

    if (step.approval || tool.sideEffect === "write") {
      if (approvedStep?.stepId !== step.id) {
        if (!options.approvals) {
          return { status: "failed", manifest: null, error: `${step.id}: approval store is unavailable` };
        }
        const approval = await options.approvals.create({
          runId: state.runId,
          stepId: step.id,
          action: step.approval?.action ?? step.op,
          summary: step.approval?.summary ?? `${step.id} requires approval before it can run.`,
          payload: (input && typeof input === "object" && !Array.isArray(input) ? input : { value: input }) as Record<string, unknown>,
          proposedBy: "agent",
          flow: { id: state.flow.id, version: state.flow.version, hash: state.flowHash },
        });
        state.nextIndex = index;
        state.steps = Object.fromEntries(steps);
        state.receipts = receipts;
        state.pending = { stepId: step.id, approvalId: approval.id, payloadHash: approval.payloadHash };
        await options.stateStore?.save(state);
        await options.ledger?.append({ actor, runId: state.runId, type: "run.paused", data: { stepId: step.id, approvalId: approval.id, payloadHash: approval.payloadHash } });
        return {
          status: "paused",
          manifest: null,
          paused: {
            reason: "approval_required",
            message: approval.summary,
            stepId: step.id,
            runId: state.runId,
            approvalId: approval.id,
          },
        };
      }
      if (approvedStep.payloadHash !== stepInputHash) {
        return { status: "failed", manifest: null, error: `${step.id}: approved payload changed before execution` };
      }
    }

    try {
      if (step.op === "workbook.write") {
        const allowed = new Set<number>();
        collectNumbers(state.inputs, allowed);
        for (const output of steps.values()) collectNumbers(output, allowed);
        assertBoundNumbers(input, allowed);
      }
      const output = await options.tools.call(step.op, input);
      const outputHash = await sha256(output);
      steps.set(step.id, output);
      receipts.push({
        stepId: step.id,
        op: step.op,
        mode: "executed",
        inputHash: stepInputHash,
        outputHash,
        output,
        startedAt: stepStartedAt,
        finishedAt: now().toISOString(),
      });
      approvedStep = null;
      state.nextIndex = index + 1;
      state.steps = Object.fromEntries(steps);
      state.receipts = receipts;
      delete state.pending;
      await options.stateStore?.save(state);
      if (cacheable && options.replay) await options.replay.set(cacheKey, {
        stepId: step.id, op: step.op, mode: "executed", inputHash: stepInputHash, outputHash, output,
        startedAt: stepStartedAt, finishedAt: now().toISOString(),
      });
      await options.ledger?.append({ actor, runId: state.runId, type: "step.completed", data: { stepId: step.id, op: step.op, inputHash: stepInputHash, outputHash } });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const manifest = await buildManifest({
        runId: state.runId, flow, flowHash: state.flowHash, inputHash: state.inputHash, inputShape: state.inputShape, steps, receipts, startedAt: state.startedAt, now, ledger: options.ledger,
        status: "failed", error: `${step.id}: ${message}`,
      });
      await options.runStore?.save(manifest);
      await options.stateStore?.delete(state.runId);
      await options.ledger?.append({ actor, runId: state.runId, type: "run.failed", data: { stepId: step.id, error: message, runHash: manifest.runHash } });
      return { status: "failed", manifest, error: `${step.id}: ${message}` };
    }
  }

  const manifest = await buildManifest({
    runId: state.runId, flow, flowHash: state.flowHash, inputHash: state.inputHash, inputShape: state.inputShape, steps, receipts, startedAt: state.startedAt, now, ledger: options.ledger,
    status: "ok",
  });
  await options.runStore?.save(manifest);
  await options.stateStore?.delete(state.runId);
  await options.ledger?.append({ actor, runId: state.runId, type: "run.completed", data: { runHash: manifest.runHash, flowHash: manifest.flowHash } });
  return { status: "ok", manifest };
}

export async function resumeFlow(
  state: FlowRunState,
  approvalId: string,
  options: {
    tools: ToolLookup;
    runStore?: FlowRunStore;
    stateStore?: FlowRunStateStore;
    approvals?: FlowApprovalStore;
    ledger?: FlowLedger;
    replay?: FlowReplayStore;
    now?: () => Date;
    randomId?: () => string;
    actor?: ActorStamp | null;
  },
): Promise<FlowRunResult> {
  if (!options.approvals) return { status: "failed", manifest: null, error: "Approval store is unavailable." };
  const approval = await options.approvals.get(approvalId);
  if (!approval) return { status: "failed", manifest: null, error: `Unknown approval: ${approvalId}` };
  if (approval.status !== "approved") return { status: "paused", manifest: null, paused: { reason: "approval_required", message: "The approval is not approved.", approvalId } };
  // An approval that records the flow it was given for only counts for that exact flow.
  if (approval.flow && approval.flow.hash !== state.flowHash) {
    return { status: "failed", manifest: null, error: `Approval ${approvalId} was given for flow ${approval.flow.id} version ${approval.flow.version} (${approval.flow.hash.slice(0, 12)}), not for this run's flow (${state.flowHash.slice(0, 12)}).` };
  }
  return runFlow(state.flow, state.inputs, { ...options, resume: { state, approval } });
}

async function buildManifest(input: {
  runId: string;
  flow: FlowDefinition;
  flowHash: string;
  inputHash: string;
  inputShape: Record<string, string[]>;
  steps: Map<string, unknown>;
  receipts: FlowStepReceipt[];
  startedAt: string;
  now: () => Date;
  ledger?: FlowLedger;
  status?: "ok" | "failed";
  error?: string;
}): Promise<FlowRunManifest> {
  const finishedAt = input.now().toISOString();
  // Pin the ledger as it stands when the run ends. The run's own closing event follows and carries this
  // manifest's hash, so manifest and ledger vouch for each other.
  const ledgerEvents = input.ledger ? await input.ledger.read() : [];
  const ledgerHead = ledgerEvents.at(-1);
  const dataEvidence = input.receipts.flatMap((receipt) => {
    const output = receipt.output as {
      snapshotId?: unknown; queryHash?: unknown; manifestHash?: unknown; columns?: unknown; parquetFiles?: unknown; lineage?: unknown;
    } | undefined;
    if (typeof output?.snapshotId !== "string" || typeof output.queryHash !== "string" || typeof output.manifestHash !== "string") return [];
    const lineage = output.lineage as {
      method?: unknown; row?: { granularity?: unknown; sourceTables?: unknown; sourceRows?: unknown; truncated?: unknown };
      columns?: unknown;
    } | undefined;
    if (!Array.isArray(output.columns) || !Array.isArray(output.parquetFiles) || !lineage?.row) return [];
    return [{
      stepId: receipt.stepId, op: receipt.op, snapshotId: output.snapshotId, queryHash: output.queryHash, manifestHash: output.manifestHash,
      columns: output.columns as string[],
      parquetFiles: output.parquetFiles as Array<{ table: string; file: string; sha256: string; rows: number }>,
      rowLineage: {
        method: lineage.method === "row_number" ? "row_number" as const : "table_scan" as const,
        granularity: lineage.row.granularity === "row" ? "row" as const : "table" as const,
        sourceTables: Array.isArray(lineage.row.sourceTables) ? lineage.row.sourceTables as Array<{ table: string; parquetFile: string; parquetHash: string; rows: number }> : [],
        sourceRowCount: Array.isArray(lineage.row.sourceRows) ? lineage.row.sourceRows.length : 0,
        truncated: lineage.row.truncated === true,
      },
      columnLineage: Array.isArray(lineage.columns) ? lineage.columns as Array<{ result: string; sources: Array<{ table: string; column: string }> }> : [],
      inputHash: receipt.inputHash, outputHash: receipt.outputHash,
    }];
  });
  const base = {
    schemaVersion: 1 as const,
    runId: input.runId,
    flowId: input.flow.id,
    flowVersion: input.flow.version,
    flowHash: input.flowHash,
    inputHash: input.inputHash,
    inputShape: input.inputShape,
    steps: input.receipts,
    outputs: outputValue(input.flow, input.steps),
    ...(input.flow.capture ? { capture: input.flow.capture } : {}),
    cellEvidence: input.receipts.flatMap((receipt) => {
      const cells = (receipt.output as { cells?: unknown } | undefined)?.cells;
      if (!Array.isArray(cells)) return [];
      return cells.flatMap((cell) => {
        if (!cell || typeof cell !== "object") return [];
        const value = cell as { sheet?: unknown; cell?: unknown; value?: unknown; formula?: unknown; source?: unknown; valueHash?: unknown };
        if (typeof value.sheet !== "string" || typeof value.cell !== "string" || typeof value.valueHash !== "string") return [];
        return [{
          stepId: receipt.stepId, op: receipt.op, sheet: value.sheet, cell: value.cell,
          ...(value.value === undefined ? {} : { value: value.value as string | number | boolean | null }),
          ...(typeof value.formula === "string" ? { formula: value.formula } : {}),
          ...(typeof value.source === "string" ? { source: value.source } : {}),
          valueHash: value.valueHash, inputHash: receipt.inputHash, outputHash: receipt.outputHash,
        }];
      });
    }),
    ...(dataEvidence.length ? { dataEvidence } : {}),
    ...(ledgerHead ? { ledger: { events: ledgerEvents.length, head: ledgerHead.hash } } : {}),
    startedAt: input.startedAt,
    finishedAt,
  };
  const manifest = { ...base, ...(input.status ? { status: input.status } : {}), ...(input.error ? { error: input.error } : {}) };
  return { ...manifest, runHash: await sha256(manifest) };
}
