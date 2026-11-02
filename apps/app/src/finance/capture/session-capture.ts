import { canonicalJson, sha256 } from "../hash";
import type { JsonValue } from "../flows/schema";
import type { CaptureDraft, CapturedToolCall, UnsupportedCapture } from "./types";

type ToolState = { status: string; input?: Record<string, unknown>; output?: unknown; time?: { start?: number; end?: number } };
type ToolPartLike = { id: string; type: string; tool?: string; callID?: string; state?: ToolState; messageID: string };
type MessageLike = { id: string; parts: ToolPartLike[] };
type RegistryLike = { list(): Array<{ name: string }>; get(name: string): unknown };

const SECRET_KEY = /(?:password|passwd|secret|token|authorization|api[_-]?key|client[_-]?secret|refresh[_-]?token|access[_-]?token|cookie)/i;
const CONTROL_OPERATION = /^finance\.flow\.(?:draft|drafts|freeze|run|run_stored|resume|approve|evidence|evidence_export|verify|repair|local_draft)$/;

export function redactCapturedValue(value: unknown, key = ""): JsonValue {
  if (SECRET_KEY.test(key)) return "[redacted]";
  if (typeof value === "string") {
    if (/^Bearer\s+/i.test(value)) return "[redacted]";
    return value.length > 20_000 ? `${value.slice(0, 20_000)}[truncated]` : value;
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.map((entry) => redactCapturedValue(entry));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([entryKey, entry]) => [entryKey, redactCapturedValue(entry, entryKey)]));
  return String(value);
}

function projectedName(name: string) {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function operationMap(registry: RegistryLike): Map<string, string> {
  const map = new Map<string, string>();
  for (const tool of registry.list()) {
    if (!tool.name.startsWith("finance.")) continue;
    map.set(projectedName(tool.name), tool.name);
  }
  return map;
}

function financeOperation(tool: string, operations: Map<string, string>): string | null {
  if (operations.has(tool)) return operations.get(tool)!;
  for (const [projected, operation] of operations) {
    if (tool.endsWith(`_${projected}`) || tool.endsWith(projected)) return operation;
  }
  return null;
}

function nativeAdapter(tool: string, input: Record<string, unknown>): { operation: string; input: Record<string, unknown> } | { unsupported: string } {
  if (tool === "read") {
    const path = typeof input.filePath === "string" ? input.filePath : typeof input.path === "string" ? input.path : "";
    if (/\.(?:csv|tsv|xlsx)$/i.test(path)) return { operation: "table.read", input: { path } };
    return { unsupported: "Native file reads are only captured for CSV, TSV, or XLSX files." };
  }
  if (tool === "write") {
    const path = typeof input.filePath === "string" ? input.filePath : typeof input.path === "string" ? input.path : "";
    const content = typeof input.content === "string" ? input.content : "";
    if (path && content) return { operation: "artifact.write", input: { path, content } };
    return { unsupported: "Native writes need a captured path and text content." };
  }
  if (tool === "browser" || tool.startsWith("browser_")) return { unsupported: "Browser task capture is not wired to a flow operation yet." };
  if (tool === "computer" || tool.startsWith("computer_")) return { unsupported: "Computer-use capture is not wired to a flow operation yet." };
  if (tool === "bash" || tool === "shell") return { unsupported: "Shell capture is deliberately unsupported until a pinned, approved script operation exists." };
  return { unsupported: `No capture adapter for tool ${tool}.` };
}

export async function captureSessionTools(input: {
  sessionId: string;
  messages: MessageLike[];
  tools: RegistryLike;
  messageIds?: string[];
}): Promise<CaptureDraft> {
  const operations = operationMap(input.tools);
  const selected = input.messageIds?.length ? new Set(input.messageIds) : null;
  const calls: CapturedToolCall[] = [];
  const unsupported: UnsupportedCapture[] = [];
  const warnings: string[] = [];
  const sourceMessageIds: string[] = [];
  for (const message of input.messages) {
    if (selected && !selected.has(message.id)) continue;
    let used = false;
    for (const part of message.parts) {
      if (part.type !== "tool" || !part.tool || !part.callID || part.state?.status !== "completed") continue;
      const rawInput = (part.state.input ?? {}) as Record<string, unknown>;
      const operation = financeOperation(part.tool, operations);
      let operationName = operation;
      let mappedInput: Record<string, unknown> | undefined;
      if (operation === "finance.operation.run") {
        const inner = rawInput.input && typeof rawInput.input === "object" && !Array.isArray(rawInput.input) ? rawInput.input as Record<string, unknown> : {};
        const op = typeof rawInput.op === "string" ? rawInput.op : "";
        operationName = op;
        mappedInput = inner;
      } else if (operation) {
        if (CONTROL_OPERATION.test(operation)) {
          unsupported.push({ callId: part.callID, tool: part.tool, reason: `${operation} is a control tool, not a repeatable data step.` });
          continue;
        }
        mappedInput = rawInput;
      } else {
        const adapted = nativeAdapter(part.tool, rawInput);
        if ("unsupported" in adapted) { unsupported.push({ callId: part.callID, tool: part.tool, reason: adapted.unsupported }); continue; }
        operationName = adapted.operation;
        mappedInput = adapted.input;
      }
      const redactedInput = redactCapturedValue(mappedInput ?? {}) as Record<string, JsonValue>;
      const redactedOutput = part.state.output === undefined ? undefined : redactCapturedValue(part.state.output);
      calls.push({
        callId: part.callID, tool: part.tool, ...(operationName ? { operation: operationName } : {}), status: "completed",
        input: redactedInput,
        ...(redactedOutput === undefined ? {} : { output: redactedOutput }),
        inputHash: await sha256(redactedInput),
        ...(redactedOutput === undefined ? {} : { outputHash: await sha256(redactedOutput) }),
        ...(part.state.time?.start ? { startedAt: new Date(part.state.time.start).toISOString() } : {}),
        ...(part.state.time?.end ? { finishedAt: new Date(part.state.time.end).toISOString() } : {}),
        source: { sessionId: input.sessionId, messageId: message.id, partId: part.id },
      });
      used = true;
    }
    if (used) sourceMessageIds.push(message.id);
  }
  if (unsupported.length) warnings.push(`${unsupported.length} tool call${unsupported.length === 1 ? "" : "s"} cannot be replayed yet.`);
  return { sourceSessionId: input.sessionId, sourceMessageIds, calls, unsupported, warnings };
}
