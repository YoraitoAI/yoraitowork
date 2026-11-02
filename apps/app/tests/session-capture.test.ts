import { describe, expect, test } from "bun:test";
import { captureSessionTools } from "../src/finance/capture/session-capture";
import { captureToFlow } from "../src/finance/capture/to-flow";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { MemoryFlowDraftStore } from "../src/finance/flows/store";

describe("session capture", () => {
  test("captures completed finance calls, ignores controls, and redacts secrets", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_1",
      tools: registry,
      messages: [{
        id: "msg_1",
        parts: [
          { id: "p1", messageID: "msg_1", type: "tool", callID: "call_1", tool: "yoraito-finance_finance_flow_draft", state: { status: "completed", input: { flow: {} }, output: "{}" } },
          { id: "p2", messageID: "msg_1", type: "tool", callID: "call_2", tool: "yoraito-finance_finance_analysis_working_capital", state: { status: "completed", input: { revenue: 1, refresh_token: "secret" }, output: { ok: true } } },
          { id: "p3", messageID: "msg_1", type: "tool", callID: "call_3", tool: "computer_act", state: { status: "completed", input: {}, output: "1" } },
        ],
      }],
    });
    expect(capture.calls).toHaveLength(1);
    expect(capture.calls[0]?.operation).toBe("finance.analysis.working_capital");
    expect(capture.calls[0]?.input.refresh_token).toBe("[redacted]");
    expect(capture.unsupported.map((entry) => entry.tool)).toEqual(["yoraito-finance_finance_flow_draft", "computer_act"]);
  });

  test("saves a captured flow draft through the finance tool", async () => {
    const registry = createFinanceToolRegistry({ flowDraftStore: new MemoryFlowDraftStore() });
    const capture = await captureSessionTools({
      sessionId: "ses_tool", tools: registry,
      messages: [{ id: "m", parts: [{ id: "p", messageID: "m", type: "tool", tool: "yoraito-finance_finance_analysis_working_capital", callID: "c", state: { status: "completed", input: { revenue: 100, cogs: 1, accounts_receivable: 1, inventory: 1, accounts_payable: 1 }, output: {} } }] }],
    });
    const result = await registry.call("finance.flow.capture", { capture, id: "captured-tool", name: "Captured tool", inputSlots: [] }) as { saved: boolean; flow?: { id: string } };
    expect(result.saved).toBe(true);
    expect(result.flow?.id).toBe("captured-tool");
  });

  test("captures the generic operation runner as the underlying operation", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_op", tools: registry,
      messages: [{ id: "m", parts: [{ id: "p", messageID: "m", type: "tool", tool: "yoraito-finance_finance_operation_run", callID: "c", state: { status: "completed", input: { op: "table.read", input: { content: "a,b\n1,2", headerRow: 0 } }, output: { headers: ["a", "b"], rows: [] } } }] }],
    });
    expect(capture.unsupported).toEqual([]);
    expect(capture.calls[0]?.operation).toBe("table.read");
    expect(capture.calls[0]?.input).toEqual({ content: "a,b\n1,2", headerRow: 0 });
  });

  test("suggests file inputs and step bindings", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_suggest", tools: registry,
      messages: [{ id: "m", parts: [{ id: "p", messageID: "m", type: "tool", tool: "yoraito-finance_finance_operation_run", callID: "c", state: { status: "completed", input: { op: "table.read", input: { path: "/tmp/orders.csv" } }, output: {} } }] }],
    });
    expect(capture.suggestions).toContainEqual(expect.objectContaining({ slot: "path", stepIndex: 0, path: "path", kind: "file", sample: "/tmp/orders.csv" }));
  });

  test("groups browser navigation, observation, and actions into one replayable step", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_browser", tools: registry,
      messages: [{ id: "m", parts: [
        { id: "p1", messageID: "m", type: "tool", tool: "browser_open", callID: "b1", state: { status: "completed", input: { url: "https://example.test/" }, output: "{}" } },
        { id: "p2", messageID: "m", type: "tool", tool: "browser_observe", callID: "b2", state: { status: "completed", input: { tabId: "tab" }, output: JSON.stringify({ elements: [{ ref: "r1", role: "textbox", name: "Name" }, { ref: "r2", role: "button", name: "Search" }] }) } },
        { id: "p3", messageID: "m", type: "tool", tool: "browser_act", callID: "b3", state: { status: "completed", input: { tabId: "tab", observationId: "o1", actions: [{ type: "fill", ref: "r1", text: "Acme" }, { type: "click", ref: "r2" }] }, output: "{}" } },
      ] }],
    });
    expect(capture.unsupported).toEqual([]);
    expect(capture.calls).toHaveLength(1);
    expect(capture.calls[0]?.operation).toBe("browser.actions");
    expect(capture.calls[0]?.input).toMatchObject({ startUrl: "https://example.test/", actions: [{ kind: "fill", target: { role: "textbox", name: "Name" }, value: "Acme" }, { kind: "click", target: { role: "button", name: "Search" } }] });
  });

  test("captures element-level computer actions as a replayable program", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_computer_actions", tools: registry,
      messages: [{ id: "m", parts: [
        { id: "p1", messageID: "m", type: "tool", tool: "computer_open", callID: "c1", state: { status: "completed", input: { app_id: "notes", mode: "control" }, output: "{}" } },
        { id: "p2", messageID: "m", type: "tool", tool: "computer_observe", callID: "c2", state: { status: "completed", input: {}, output: JSON.stringify({ elements: [{ ref: "r1", role: "button", label: "Save" }] }) } },
        { id: "p3", messageID: "m", type: "tool", tool: "computer_act", callID: "c3", state: { status: "completed", input: { action: { type: "press", ref: "r1" } }, output: "{}" } },
      ] }],
    });
    expect(capture.unsupported).toEqual([]);
    expect(capture.calls[0]?.operation).toBe("computer.program");
    expect(String(capture.calls[0]?.input.code)).toContain("tools.ui.click");
    expect(String(capture.calls[0]?.input.code)).toContain("Save");
  });

  test("captures browser checkbox and scroll actions", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_browser_edges", tools: registry,
      messages: [{ id: "m", parts: [
        { id: "p1", messageID: "m", type: "tool", tool: "browser_open", callID: "b1", state: { status: "completed", input: { url: "https://example.test/" }, output: "{}" } },
        { id: "p2", messageID: "m", type: "tool", tool: "browser_observe", callID: "b2", state: { status: "completed", input: { tabId: "tab" }, output: JSON.stringify({ elements: [{ ref: "r1", role: "checkbox", name: "Agree" }] }) } },
        { id: "p3", messageID: "m", type: "tool", tool: "browser_act", callID: "b3", state: { status: "completed", input: { tabId: "tab", observationId: "o1", actions: [{ type: "set_checked", ref: "r1", checked: true }, { type: "scroll", x: 10, y: 20, deltaY: 400 }] }, output: "{}" } },
      ] }],
    });
    expect(capture.calls[0]?.operation).toBe("browser.actions");
    expect((capture.calls[0]?.input as { actions: unknown[] }).actions).toMatchObject([{ kind: "check", checked: true }, { kind: "scroll", deltaY: 400 }]);
  });

  test("captures a computer program and adds the required session input and approval", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_computer", tools: registry,
      messages: [{ id: "m", parts: [{ id: "p", messageID: "m", type: "tool", tool: "computer_run", callID: "c", state: { status: "completed", input: { surface: "computer", code: "return 1" }, output: "1" } }] }],
    });
    const result = captureToFlow({ capture, id: "computer-flow", name: "Computer flow", inputSlots: [], tools: registry });
    expect(result.errors).toEqual([]);
    expect(result.flow?.inputSlots.map((slot) => slot.name)).toContain("computerSessionId");
    expect(result.flow?.steps[0]?.approval?.action).toBe("computer.program");
  });

  test("converts a captured finance call into a validated flow and rejects unsupported steps", async () => {
    const registry = createFinanceToolRegistry();
    const capture = await captureSessionTools({
      sessionId: "ses_1", tools: registry,
      messages: [{ id: "m", parts: [{ id: "p", messageID: "m", type: "tool", tool: "yoraito-finance_finance_analysis_working_capital", callID: "c", state: { status: "completed", input: { revenue: 100, cogs: 1, accounts_receivable: 1, inventory: 1, accounts_payable: 1 }, output: {} } }] }],
    });
    const result = captureToFlow({ capture, id: "captured", name: "Captured", inputSlots: [], tools: registry });
    expect(result.errors).toEqual([]);
    expect(result.flow.steps[0]?.op).toBe("finance.analysis.working_capital");
    const blocked = captureToFlow({ capture: { ...capture, unsupported: [{ callId: "x", tool: "bash", reason: "no" }] }, id: "blocked", name: "Blocked", inputSlots: [], tools: registry });
    expect(blocked.errors[0]).toContain("bash");
  });
});
