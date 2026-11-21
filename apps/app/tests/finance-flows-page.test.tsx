import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { FinanceFlowsPage } from "../src/react-app/domains/finance-flows/finance-flows-page";
import { usePanelTabStore } from "../src/react-app/domains/session/panel/panel-tab-store";
import { useUiStateStore } from "../src/react-app/shell/ui-state-store";

beforeAll(() => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

describe("finance flows page", () => {
  test("renders a pending approval and calls the desktop approval bridge", async () => {
    const calls: string[] = [];
    let status: "pending" | "approved" = "pending";
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string, ...args: unknown[]) => {
        calls.push(`${command}:${args.join(",")}`);
        if (command === "financeDecisionList") return [];
        if (command === "financeScheduleList") return [];
        if (command === "financeDecisionRecord") return { id: args[0], version: 2 };
        if (command === "financeFlowDrafts") return [];
        if (command === "financeFlowList") return [{ id: "revenue-scenario", name: "Revenue scenario", version: 1, pack: "close", frozenHash: "a".repeat(64) }];
        if (command === "financeFlowRuns") return [];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
        if (command === "financeConnectorList") return [];
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        if (command === "financeFlowApprove") { status = "approved"; return { id: args[0], status: "approved" }; }
        if (command === "financeFlowRunStored") return { status: "ok" };
        if (command === "financeFlowDraft") return { ok: true, errors: [], hash: "c".repeat(64) };
        if (command === "financeFlowLocalDraft") return { flow: { id: "local", name: "Local", version: 1, steps: [] }, raw: "{}" };
        if (command === "financeFlowFreeze") return { id: "revenue-scenario", version: 1, hash: "c".repeat(64) };
        if (command === "financeFlowApprovals") return [{
          id: "fap_1", runId: "run_1", stepId: "commit", action: "journal.commit",
          summary: "Commit approved journal", payloadHash: "b".repeat(64), status,
          proposedAt: "2026-10-31T00:00:00.000Z", approvedBy: status === "approved" ? "reviewer" : undefined,
        }];
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<FinanceFlowsPage />);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(container.textContent).toContain("Waiting for approval");
      expect(container.textContent).toContain("Draft, review, or freeze a flow");
      expect(container.textContent).toContain("Commit approved journal");
      const approve = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Approve"));
      expect(approve).toBeTruthy();
      await act(async () => {
        approve?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(calls.some((call) => call.startsWith("financeFlowApprove:fap_1,reviewer"))).toBe(true);
      const run = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Run"));
      expect(run).toBeTruthy();
      await act(async () => {
        run?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(calls.some((call) => call.startsWith("financeFlowRunStored:revenue-scenario"))).toBe(true);
    } finally {
      await act(async () => {
        root.unmount();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("reviews a browser demonstration and creates a flow draft", async () => {
    const calls: string[] = [];
    const demo = {
      id: "11111111-1111-4111-8111-111111111111", phase: "draft", tabId: "tab-1",
      steps: [
        { id: 1, kind: "navigate", explanation: "Open the registry", revision: 0 },
        { id: 2, kind: "fill", target: { role: "textbox", name: "Name" }, parameter: "input_2", explanation: "Enter the person name", revision: 0 },
        { id: 3, kind: "extract", target: { role: "heading", name: "Status" }, field: "field_3", explanation: "Collect the status", revision: 0 },
      ],
    };
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string, ...args: unknown[]) => {
        calls.push(`${command}:${args.join(",")}`);
        if (command === "financeDecisionList" || command === "financeScheduleList" || command === "financeFlowDrafts" || command === "financeFlowRuns" || command === "financeFlowApprovals") return [];
        if (command === "financeFlowList") return [];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeBrowserDemo") { const input = typeof args[0] === "string" ? JSON.parse(args[0]) as { action?: string } : args[0] as { action?: string }; return input?.action === "read" ? { demonstration: demo, tabs: [] } : { demonstration: demo }; }
        if (command === "financeConnectorList") return [];
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<FinanceFlowsPage />);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(container.textContent).toContain("Record or convert a browser task");
      expect((container.querySelector('input[aria-label="Explanation for step 2"]') as HTMLInputElement | null)?.value).toBe("Enter the person name");
      expect((container.querySelector('input[aria-label="Parameter for step 2"]') as HTMLInputElement | null)?.value).toBe("input_2");
      const create = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Create flow draft"));
      expect(create).toBeTruthy();
      await act(async () => {
        create?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(container.textContent).toContain("Browser flow draft created");
      expect((container.querySelector("[data-flow-draft] textarea") as HTMLTextAreaElement | null)?.value).toContain("browser.run");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("lists snapshots and inspects manifest and Parquet tables", async () => {
    const calls: string[] = [];
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string, ...args: unknown[]) => {
        calls.push(`${command}:${args.join(",")}`);
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowApprovals", "financeConnectorList"].includes(command)) return [];
        if (command === "financeFlowRuns") return [{ runId: "run_layout", flowId: "close-report", flowVersion: 1, finishedAt: "2026-11-01T00:00:00.000Z", runHash: "c".repeat(64), status: "ok" }];
        if (command === "financeFlowList") return [];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        if (command === "financeDataSnapshotList") return { snapshots: [{ snapshotId: "sep", entity: "Reference", period: "2026-09", createdAt: "2026-11-03T00:00:00.000Z", files: 1, parquetTables: 1 }] };
        if (command === "financeDataSnapshotInspect") return { snapshotId: "sep", manifest: { files: [{ name: "01-orders.csv", sourceHash: "a".repeat(64), bytes: 32 }] }, parquet: [{ table: "orders", file: "orders.parquet", bytes: 128 }] };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(container.textContent).toContain("Snapshots");
      expect(container.textContent).toContain("sep");
      const inspect = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Inspect"));
      expect(inspect).toBeTruthy();
      await act(async () => { inspect?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(container.querySelector("[data-snapshot-detail]")?.textContent).toContain("orders.parquet");
      expect(container.querySelector("[data-snapshot-detail]")?.textContent).toContain("01-orders.csv");
      expect(calls.some((call) => call.startsWith("financeDataSnapshotInspect:sep"))).toBe(true);
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("captures a session into a flow draft review", async () => {
    const calls: string[] = [];
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        calls.push(command);
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowRuns", "financeFlowApprovals", "financeConnectorList"].includes(command)) return [];
        if (command === "financeFlowList") return [];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<FinanceFlowsPage
          captureSessions={[{ id: "ses_1", title: "Month-end run" }]}
          onCaptureSession={async (input) => {
            expect(input.sessionId).toBe("ses_1");
            return {
              flow: { id: "captured-flow", name: "Captured flow", version: 1, steps: [{ id: "step_1", op: "table.read", input: { path: "orders.csv" } }] },
              capture: { calls: [{ operation: "table.read", tool: "table.read", input: { path: "orders.csv" } }], unsupported: [] },
            };
          }}
        />);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await act(async () => {
        const select = container.querySelector('select[aria-label="Session to capture"]') as HTMLSelectElement | null;
        select!.value = "ses_1";
        select!.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      await act(async () => {
        const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes("Capture as flow"));
        button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect((container.querySelector("[data-flow-draft] textarea") as HTMLTextAreaElement | null)?.value).toContain("captured-flow");
      expect(container.textContent).toContain("1 captured steps");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});

describe("finance flows page: layout", () => {
  const mount = async (simple: boolean) => {
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowApprovals", "financeConnectorList"].includes(command)) return [];
        if (command === "financeFlowRuns") return [{ runId: "run_layout", flowId: "close-report", flowVersion: 1, finishedAt: "2026-11-01T00:00:00.000Z", runHash: "c".repeat(64), status: "ok" }];
        if (command === "financeFlowList") return [];
        if (command === "financeCapabilityList") return [{ id: "connector.tally", label: "Tally", kind: "connector", group: "connectors", description: "Tally", canRead: true, canWrite: true, canSync: false, canOcr: false, approvalRequired: true, configured: true, localOnly: true }];
        if (command === "financeSourceList") return [{ connectionId: "local-folder", scopeId: "/tmp/inbox", status: "ok", itemCount: 2, lastSyncAt: "2026-11-01T00:00:00.000Z" }];
        if (command === "financeSourceWatchList") return [{ id: "watch-1", path: "/tmp/inbox", flowId: "orders", enabled: true, recursive: true, lastStatus: "ok" }];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => { root.render(<FinanceFlowsPage simple={simple} />); await new Promise((resolve) => setTimeout(resolve, 20)); });
    return { container, done: () => act(async () => { root.unmount(); container.remove(); delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__; }) };
  };

  test("uses the settings shell and keeps the simple sections in order", async () => {
    const { container, done } = await mount(true);
    try {
      const shell = container.querySelector("[data-flows-shell]");
      expect(shell?.getAttribute("data-flows-shell")).toBe("simple");
      expect(shell?.className).toContain("max-w-3xl");
      const list = container.querySelector("[data-flows-list]");
      const recent = container.querySelector("[data-flows-recent]");
      const journal = container.querySelector("[data-journal-section]");
      expect(list).toBeTruthy();
      expect(recent).toBeTruthy();
      expect(journal).toBeTruthy();
      expect(list!.compareDocumentPosition(recent!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(recent!.compareDocumentPosition(journal!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(container.textContent).not.toContain("Local actor");
      expect(container.textContent).toContain("Available here");
      expect(container.textContent).toContain("Tally");
      expect(container.textContent).toContain("Watched folders");
      expect(container.textContent).toContain("/tmp/inbox");
      expect(container.textContent).toContain("2 items");
    } finally { await done(); }
  });

  test("keeps the legacy layout behind the flag", async () => {
    const { container, done } = await mount(false);
    try {
      const shell = container.querySelector("[data-flows-shell]");
      expect(shell?.getAttribute("data-flows-shell")).toBe("legacy");
      expect(shell?.className).toContain("max-w-6xl");
      expect(container.textContent).toContain("Local actor");
    } finally { await done(); }
  });
});

describe("finance flows page: typed inputs", () => {
  test("renders and chooses a folder input", async () => {
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowRuns", "financeFlowApprovals", "financeConnectorList", "financeCapabilityList", "financeSourceList", "financeSourceWatchList"].includes(command)) return [];
        if (command === "financeFlowList") return [{ id: "folder-flow", name: "Folder flow", version: 1, inputSlots: [{ name: "inbox", label: "Inbox", required: true, kind: "folder" }], steps: [] }];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        if (command === "pickDirectory") return "/tmp/inbox";
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(container.textContent).toContain("Choose folder");
      const choose = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Choose folder"));
      await act(async () => { choose?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect((container.querySelector('input[aria-label="Inbox"]') as HTMLInputElement | null)?.value ?? (container.querySelector("input[value='/tmp/inbox']") as HTMLInputElement | null)?.value).toBe("/tmp/inbox");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});

describe("finance flows page: session side panel", () => {
  test("opens a selected run in the existing right panel instead of the page", async () => {
    usePanelTabStore.getState().clearSession("ses_flows");
    useUiStateStore.getState().setSidePanelState("ses_flows", null);
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowList", "financeConnectorList", "financeFlowApprovals"].includes(command)) return [];
        if (command === "financeFlowRuns") return [{ runId: "run_panel", flowId: "close-report", flowVersion: 2, finishedAt: "2026-11-01T00:00:00.000Z", runHash: "c".repeat(64), status: "failed", error: "A step failed." }];
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple sessionId="ses_flows" workspaceRoot="/tmp/workspace" />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      const row = container.querySelector("[data-flow-run='run_panel']") as HTMLButtonElement | null;
      expect(row).toBeTruthy();
      await act(async () => { row?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 10)); });
      const tab = usePanelTabStore.getState().sessions.ses_flows?.tabs.find((entry) => entry.type === "flow-run");
      expect(tab).toMatchObject({ type: "flow-run", runId: "run_panel", flowName: "close-report", status: "failed" });
      expect(useUiStateStore.getState().sidePanelState.ses_flows).toBe("panel");
      expect(container.querySelector("[data-flow-run-detail]")).toBeNull();
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      usePanelTabStore.getState().clearSession("ses_flows");
      useUiStateStore.getState().setSidePanelState("ses_flows", null);
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});

describe("finance flows page: a run you start opens for you", () => {
  const bridge = (onRun: () => Promise<unknown>) => ({
    invokeDesktop: async (command: string) => {
      if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowRuns", "financeConnectorList", "financeFlowApprovals"].includes(command)) return [];
      if (command === "financeFlowList") return [{ id: "close-report", name: "Close report", version: 1, pack: "close", frozenHash: "a".repeat(64), inputSlots: [] }];
      if (command === "financeFlowRunStored") return onRun();
      if (command === "financeFlowEvidence") return { run: { runId: "run_new", flowId: "close-report", flowVersion: 1, runHash: "c".repeat(64), status: "ok" }, approvals: [], ledger: [{ type: "run.completed" }, { type: "run.started" }], verified: true };
      if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
      if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
      if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
      return null;
    },
  });
  const manifest = { runId: "run_new", flowId: "close-report", flowVersion: 1, finishedAt: "2026-11-01T00:00:00.000Z", runHash: "c".repeat(64), status: "ok" };
  const clickRun = async (container: HTMLElement) => {
    const run = [...container.querySelectorAll("button")].find((button) => button.textContent === "Run");
    expect(run).toBeTruthy();
    await act(async () => { run?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 10)); });
  };
  const reset = () => { usePanelTabStore.getState().clearSession("ses_own_run"); useUiStateStore.getState().setSidePanelState("ses_own_run", null); };

  test("the run opens in the side panel and the Open run button stays as a fallback", async () => {
    reset();
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = bridge(async () => ({ status: "ok", manifest }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple sessionId="ses_own_run" workspaceRoot="/tmp/workspace" />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      await clickRun(container);
      expect(usePanelTabStore.getState().sessions.ses_own_run?.tabs.find((entry) => entry.type === "flow-run")).toMatchObject({ runId: "run_new" });
      expect(useUiStateStore.getState().sidePanelState.ses_own_run).toBe("panel");
      expect(container.querySelector("[data-flow-open-run]")).toBeTruthy();
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove(); reset();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("a failed run opens too, and running again focuses its tab instead of adding a second", async () => {
    reset();
    const failed = { ...manifest, status: "failed", error: "Totals do not match" };
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = bridge(async () => ({ status: "failed", manifest: failed }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple sessionId="ses_own_run" workspaceRoot="/tmp/workspace" />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      await clickRun(container);
      await clickRun(container);
      const tabs = usePanelTabStore.getState().sessions.ses_own_run?.tabs.filter((entry) => entry.type === "flow-run") ?? [];
      expect(tabs).toHaveLength(1);
      expect(tabs[0]).toMatchObject({ runId: "run_new", status: "failed" });
      expect(useUiStateStore.getState().sidePanelState.ses_own_run).toBe("panel");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove(); reset();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("with no chat session the run shows inline, and its ids and hashes sit under Technical details", async () => {
    const withSteps = { ...manifest, steps: [{ stepId: "a", op: "table.read", mode: "executed", inputHash: "1".repeat(64), outputHash: "2".repeat(64) }, { stepId: "b", op: "table.group", mode: "cached", inputHash: "1".repeat(64), outputHash: "3".repeat(64) }] };
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = bridge(async () => ({ status: "ok", manifest: withSteps }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple workspaceRoot="/tmp/workspace" />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      await clickRun(container);
      const detail = container.querySelector("[data-flow-run-detail]");
      expect(detail).toBeTruthy();
      expect(detail?.querySelector("[data-flow-run-summary]")?.textContent).toContain("2 steps, 1 from cache");
      const technical = detail?.querySelector("[data-flow-technical]");
      expect(technical).toBeTruthy();
      // The run id and its hash are not shown above Technical details.
      const visible = (detail?.textContent ?? "").replace(technical?.textContent ?? "", "");
      expect(visible).not.toContain("run_new");
      expect(visible).not.toContain("c".repeat(16));
      expect(technical?.textContent).toContain("run_new");
      // The ledger verdict is visible here too, not only in the side panel.
      const ledger = detail?.querySelector("[data-flow-ledger-line]");
      expect(ledger?.textContent).toContain("Ledger verified · 2 events");
      expect(ledger?.closest("[data-flow-technical]")).toBeNull();
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("a run that finishes after the person left the page is not opened for them", async () => {
    reset();
    let finish: (value: unknown) => void = () => undefined;
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = bridge(() => new Promise((resolve) => { finish = resolve; }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(<FinanceFlowsPage simple sessionId="ses_own_run" workspaceRoot="/tmp/workspace" />); await new Promise((resolve) => setTimeout(resolve, 20)); });
      await clickRun(container);
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 10)); });
      await act(async () => { finish({ status: "ok", manifest }); await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(usePanelTabStore.getState().sessions.ses_own_run?.tabs.find((entry) => entry.type === "flow-run")).toBeUndefined();
      expect(useUiStateStore.getState().sidePanelState.ses_own_run ?? null).toBeNull();
    } finally {
      container.remove(); reset();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});

describe("finance flows page: approved, ready to resume", () => {
  const mount = async (runs: unknown[]) => {
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeFlowList", "financeConnectorList"].includes(command)) return [];
        if (command === "financeFlowRuns") return runs;
        if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["reviewer"] };
        if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
        if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
        if (command === "financeFlowApprovals") return [{ id: "fap_9", runId: "run_9", stepId: "release", action: "release", summary: "Release the close report", payloadHash: "b".repeat(64), status: "approved", proposedAt: "2026-10-31T00:00:00.000Z", approvedBy: "reviewer" }];
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => { root.render(<FinanceFlowsPage />); await new Promise((resolve) => setTimeout(resolve, 20)); });
    return { container, done: () => act(async () => root.unmount()) };
  };
  const resumeButtons = (container: HTMLElement) => [...container.querySelectorAll("button")].filter((button) => button.textContent?.includes("Resume"));

  test("an approved run that has not finished offers Resume", async () => {
    const { container, done } = await mount([]);
    try { expect(resumeButtons(container).length).toBe(1); } finally { await done(); }
  });

  test("an approval whose run already finished does not offer Resume", async () => {
    const { container, done } = await mount([{ runId: "run_9", flowId: "close-report", flowVersion: 1, finishedAt: "2026-11-01T00:00:00.000Z", runHash: "c".repeat(64), status: "ok" }]);
    try {
      expect(resumeButtons(container).length).toBe(0);
      expect(container.textContent).toContain("No approved runs are waiting to resume.");
    } finally { await done(); }
  });
});
