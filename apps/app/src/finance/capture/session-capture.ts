import { canonicalJson, sha256 } from "../hash";
import type { JsonValue } from "../flows/schema";
import type { CaptureDraft, CaptureInputSuggestion, CapturedToolCall, UnsupportedCapture } from "./types";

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
  if (tool === "computer" || tool.startsWith("computer_")) {
    const code = typeof input.code === "string" ? input.code : "";
    if (!code) return { unsupported: "Only captured computer programs can be replayed; element-level computer actions are not replayable yet." };
    return { operation: "computer.program", input: { sessionId: "{{inputs.computerSessionId}}", surface: typeof input.surface === "string" ? input.surface : "computer", code, ...(input.input === undefined ? {} : { input: input.input }) } };
  }
  if (tool === "browser" || tool.startsWith("browser_")) return { unsupported: "Browser task capture is not wired to a flow operation yet." };
  if (tool === "bash" || tool === "shell") {
    const command = typeof input.command === "string" ? input.command : "";
    if (!command) return { unsupported: "Shell call had no command." };
    if (/authorization|bearer|password|secret|token|api[_-]?key/i.test(command)) return { unsupported: "Shell command contains a likely secret and was not captured." };
    return { operation: "shell.run", input: { command, ...(typeof input.cwd === "string" ? { cwd: input.cwd } : {}) } };
  }
  return { unsupported: `No capture adapter for tool ${tool}.` };
}

function parsed(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  if (typeof value === "string") { try { const next = JSON.parse(value); return next && typeof next === "object" ? next as Record<string, unknown> : null; } catch { return null; } }
  return null;
}

function observationElements(value: unknown): Map<string, { role?: string; name?: string; tag?: string }> {
  const result = new Map<string, { role?: string; name?: string; tag?: string }>();
  const body = parsed(value);
  const add = (elements: unknown) => {
    if (!Array.isArray(elements)) return;
    for (const entry of elements) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.ref !== "string" || typeof item.role !== "string") continue;
      result.set(item.ref, { role: item.role, ...(typeof item.name === "string" ? { name: item.name } : {}), ...(typeof item.tag === "string" ? { tag: item.tag } : {}) });
    }
  };
  add(body?.elements);
  add((body?.diff as Record<string, unknown> | undefined)?.added);
  return result;
}

function computerElements(value: unknown): Map<string, { role?: string; name?: string }> {
  const result = new Map<string, { role?: string; name?: string }>();
  const body = parsed(value);
  const add = (elements: unknown) => {
    if (!Array.isArray(elements)) return;
    for (const entry of elements) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.ref !== "string" || typeof item.role !== "string") continue;
      const name = typeof item.name === "string" ? item.name : typeof item.label === "string" ? item.label : undefined;
      result.set(item.ref, { role: item.role, ...(name ? { name } : {}) });
    }
  };
  add(body?.elements);
  add((body?.diff as Record<string, unknown> | undefined)?.added);
  return result;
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
  const suggestions: CaptureInputSuggestion[] = [];
  let browserGroup: { startUrl: string; actions: Array<{ kind: "click" | "fill" | "select" | "key" | "check" | "scroll" | "attach"; target?: { role?: string; name?: string; tag?: string }; value?: string; key?: string; checked?: boolean; files?: string[]; x?: number; y?: number; deltaY?: number }>; source: CapturedToolCall["source"]; callId: string } | null = null;
  const browserRefs = new Map<string, Map<string, { role?: string; name?: string; tag?: string }>>();
  let computerGroup: { code: string[]; source: CapturedToolCall["source"]; callId: string } | null = null;
  const computerRefs = new Map<string, Map<string, { role?: string; name?: string }>>();
  const flushComputer = async () => {
    if (!computerGroup) return;
    const group = computerGroup;
    computerGroup = null;
    if (!group.code.length) return;
    const code = `// Captured OpenWork computer actions\n${group.code.join("\n")}`;
    const input = { sessionId: "{{inputs.computerSessionId}}", surface: "computer", code } as unknown as Record<string, JsonValue>;
    calls.push({ callId: group.callId, tool: "computer", operation: "computer.program", status: "completed", input, inputHash: await sha256(input), source: group.source });
  };
  const openComputer = (part: { callID: string; id: string }, message: { id: string }, code: string) => {
    computerGroup ??= { code: [], source: { sessionId: input.sessionId, messageId: message.id, partId: part.id }, callId: part.callID };
    computerGroup.code.push(code);
  };
  const flushBrowser = async () => {
    if (!browserGroup) return;
    const group = browserGroup;
    browserGroup = null;
    if (!group.actions.length) return;
    const input = { startUrl: group.startUrl, actions: group.actions } as unknown as Record<string, JsonValue>;
    calls.push({ callId: group.callId, tool: "browser", operation: "browser.actions", status: "completed", input, inputHash: await sha256(input), source: group.source, ...(group.actions.length ? { warning: undefined } : {}) });
  };
  const sourceMessageIds: string[] = [];
  for (const message of input.messages) {
    if (selected && !selected.has(message.id)) continue;
    let used = false;
    for (const part of message.parts) {
      if (part.type !== "tool" || !part.tool || !part.callID || part.state?.status !== "completed") continue;
      const rawInput = (part.state.input ?? {}) as Record<string, unknown>;
      const browserTool = /^browser_(?:open|navigate|observe|act|tabs|handoff|extract)$/.test(part.tool);
      const computerTool = /^computer_(?:open|observe|act|run|script)$/.test(part.tool);
      if (computerTool) {
        used = true;
        if (part.tool === "computer_run" || part.tool === "computer_script") {
          const code = typeof rawInput.code === "string" ? rawInput.code : "";
          if (!code) { unsupported.push({ callId: part.callID, tool: part.tool, reason: "Computer program had no code." }); continue; }
          await flushBrowser();
          await flushComputer();
          const inputValue = { sessionId: "{{inputs.computerSessionId}}", surface: typeof rawInput.surface === "string" ? rawInput.surface : "computer", code, ...(rawInput.input === undefined ? {} : { input: rawInput.input }) } as unknown as Record<string, JsonValue>;
          calls.push({ callId: part.callID, tool: part.tool, operation: "computer.program", status: "completed", input: inputValue, inputHash: await sha256(inputValue), source: { sessionId: input.sessionId, messageId: message.id, partId: part.id } });
          continue;
        }
        if (part.tool === "computer_open") {
          await flushBrowser(); await flushComputer();
          const appId = typeof rawInput.app_id === "string" ? rawInput.app_id : typeof rawInput.appId === "string" ? rawInput.appId : "";
          const mode = typeof rawInput.mode === "string" ? rawInput.mode : "control";
          const line = appId
            ? `await tools.ui.open({ appId: ${JSON.stringify(appId)}, mode: ${JSON.stringify(mode)}, purpose: ${JSON.stringify("Replay captured task")} });`
            : `await tools.ui.open({ mode: ${JSON.stringify(mode)}, purpose: ${JSON.stringify("Replay captured task")} });`;
          openComputer(part as { callID: string; id: string }, message, line);
          continue;
        }
        if (part.tool === "computer_observe") {
          const refs = computerElements(part.state.output);
          if (refs.size) computerRefs.set("computer", refs);
          continue;
        }
        if (part.tool === "computer_act") {
          if (!computerGroup) { unsupported.push({ callId: part.callID, tool: part.tool, reason: "Computer action has no captured open/observe context." }); continue; }
          const group = computerGroup;
          const refs = computerRefs.get("computer") ?? new Map();
          const actions = Array.isArray(rawInput.actions) ? rawInput.actions : rawInput.action ? [rawInput.action] : [];
          for (const rawAction of actions) {
            if (!rawAction || typeof rawAction !== "object") continue;
            const action = rawAction as Record<string, unknown>;
            const type = typeof action.type === "string" ? action.type : "";
            const target = typeof action.ref === "string" ? refs.get(action.ref) : undefined;
            if (["press", "set_value"].includes(type) && target) {
              if (type === "press") group.code.push(`await tools.ui.click({ target: ${JSON.stringify(target)} });`);
              else group.code.push(`await tools.ui.fill({ target: ${JSON.stringify(target)}, text: ${JSON.stringify(typeof action.text === "string" ? action.text : "")} });`);
            } else if (type === "key" && typeof action.key === "string") {
              if (typeof action.ref === "string") group.code.push(`await tools.ui.observe({ screenshot: true }); await tools.ui.act({ action: ${JSON.stringify(action)} });`);
              else group.code.push(`await tools.ui.key({ key: ${JSON.stringify(action.key)}${Array.isArray(action.modifiers) && action.modifiers.length ? `, modifiers: ${JSON.stringify(action.modifiers)}` : ""} });`);
            } else if (["click", "double_click", "triple_click", "type", "move", "scroll", "drag", "wait"].includes(type)) {
              group.code.push(`await tools.ui.observe({ screenshot: true }); await tools.ui.act({ action: ${JSON.stringify(action)} });`);
            } else {
              unsupported.push({ callId: part.callID, tool: part.tool, reason: `Computer action ${type || "unknown"} is not replayable yet.` });
            }
          }
          continue;
        }
      }
      if (browserTool) {
        used = true;
        if (part.tool === "browser_tabs") continue;
        if (part.tool === "browser_handoff") {
          await flushBrowser();
          const handoffInput = { prompt: "Complete the browser sign-in or handoff, then approve to continue.", instructions: "Finish the required browser step in the OpenWork browser, then approve this flow step." } as unknown as Record<string, JsonValue>;
          calls.push({ callId: part.callID, tool: part.tool, operation: "human.step", status: "completed", input: handoffInput, inputHash: await sha256(handoffInput), source: { sessionId: input.sessionId, messageId: message.id, partId: part.id } });
          continue;
        }
        if (part.tool === "browser_extract") {
          unsupported.push({ callId: part.callID, tool: part.tool, reason: "Browser text extraction needs a deterministic selector, not a natural-language question." });
          continue;
        }
        if (part.tool === "browser_observe") {
          const tab = typeof rawInput.tabId === "string" ? rawInput.tabId : "";
          const refs = observationElements(part.state.output);
          if (refs.size) browserRefs.set(tab, refs);
          else if (part.state.output !== undefined) {
            const refsAfter = observationElements(part.state.output);
            if (refsAfter.size) browserRefs.set(tab, refsAfter);
          }
          continue;
        }
        if (part.tool === "browser_open" || part.tool === "browser_navigate") {
          await flushBrowser();
          const startUrl = typeof rawInput.url === "string" ? rawInput.url : "";
          if (!startUrl) { unsupported.push({ callId: part.callID, tool: part.tool, reason: "Browser navigation had no URL." }); continue; }
          browserGroup = { startUrl, actions: [], callId: part.callID, source: { sessionId: input.sessionId, messageId: message.id, partId: part.id } };
          continue;
        }
        if (part.tool === "browser_act") {
          if (!browserGroup) { unsupported.push({ callId: part.callID, tool: part.tool, reason: "Browser action has no captured navigation." }); continue; }
          const tab = typeof rawInput.tabId === "string" ? rawInput.tabId : "";
          const refs = browserRefs.get(tab) ?? new Map();
          const rawActions = Array.isArray(rawInput.actions) ? rawInput.actions : rawInput.action ? [rawInput.action] : [];
          for (const rawAction of rawActions) {
            if (!rawAction || typeof rawAction !== "object") continue;
            const action = rawAction as Record<string, unknown>;
            const type = typeof action.type === "string" ? action.type : "";
            if (!["click", "fill", "select", "key", "set_checked", "scroll", "attach"].includes(type)) {
              unsupported.push({ callId: part.callID, tool: part.tool, reason: `Browser action type ${type || "unknown"} is not replayable.` });
              continue;
            }
            const target = typeof action.ref === "string" ? refs.get(action.ref) : undefined;
            if (type !== "scroll" && !target) { unsupported.push({ callId: part.callID, tool: part.tool, reason: `Browser action references an unknown element ${String(action.ref ?? "")}.` }); continue; }
            browserGroup.actions.push({
              kind: type === "set_checked" ? "check" : type === "scroll" ? "scroll" : type as "click" | "fill" | "select" | "key",
              ...(type === "scroll" ? {} : { target }),
              ...(typeof action.text === "string" ? { value: action.text } : {}),
              ...(Array.isArray(action.values) && typeof action.values[0] === "string" ? { value: action.values[0] } : {}),
              ...(typeof action.key === "string" ? { key: action.key } : {}),
              ...(typeof action.checked === "boolean" ? { checked: action.checked } : {}),
              ...(Array.isArray(action.files) ? { files: action.files.filter((file): file is string => typeof file === "string") } : {}),
              ...(typeof action.x === "number" ? { x: action.x } : {}),
              ...(typeof action.y === "number" ? { y: action.y } : {}),
              ...(typeof action.deltaY === "number" ? { deltaY: action.deltaY } : {}),
            });
          }
          continue;
        }
      }
      await flushBrowser();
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
  await flushBrowser();
  await flushComputer();
  if (unsupported.length) warnings.push(`${unsupported.length} tool call${unsupported.length === 1 ? "" : "s"} cannot be replayed yet.`);
  const seen = new Set<string>();
  calls.forEach((call, stepIndex) => {
    const visit = (value: unknown, path: string, key: string) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [entryKey, entry] of Object.entries(value)) visit(entry, path ? `${path}.${entryKey}` : entryKey, entryKey);
        return;
      }
      if (typeof value !== "string" || value.length > 500 || SECRET_KEY.test(key)) return;
      const lower = key.toLowerCase();
      const kind = /(?:path|file)$/.test(lower) ? "file" : /(?:url|uri)$/.test(lower) ? "url" : /date|period/.test(lower) ? "date" : /entity|client|customer|vendor/.test(lower) ? "entity" : "";
      if (!kind) return;
      const base = lower.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "value";
      let slot = base;
      let suffix = 2;
      while (seen.has(slot)) slot = `${base}_${suffix++}`;
      seen.add(slot);
      suggestions.push({ slot, label: slot.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), stepIndex, path, kind, sample: kind === "url" ? new URL(value).origin : value });
    };
    visit(call.input, "", "");
  });
  return { sourceSessionId: input.sessionId, sourceMessageIds, calls, unsupported, warnings, suggestions };
}
