import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { FlowRunPanel } from "../src/react-app/domains/finance-flows/flow-run-panel";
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

describe("flow run panel", () => {
  test("shows run evidence and opens a finance output as an artifact tab", async () => {
    const sessionId = "ses_run_panel";
    usePanelTabStore.getState().clearSession(sessionId);
    useUiStateStore.getState().setSidePanelState(sessionId, null);
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
        if (command === "financeArtifactStat") return { exists: true, isFile: true, size: 1024, updatedAt: Date.now() };
        if (command === "financeFlowEvidence") {
          return {
            run: {
              runId: "run_panel",
              flowId: "close-report",
              flowVersion: 2,
              runHash: "a".repeat(64),
              status: "ok",
              finishedAt: "2026-11-01T00:00:00.000Z",
              inputShape: { orders: ["order_id", "subtotal"] },
              steps: [{ stepId: "source", op: "source.sync", mode: "executed", inputHash: "b".repeat(64), outputHash: "c".repeat(64), output: { added: [{ id: "a" }], changed: [], skipped: [] }, startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:01.000Z" }, { stepId: "workbook", op: "workbook.write", mode: "executed", inputHash: "b".repeat(64), outputHash: "c".repeat(64), startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:01.000Z" }],
              outputs: { workbook: { path: "/tmp/workspace/report.xlsx", sha256: "d".repeat(64) } },
            },
            approvals: [{ id: "fap_1", stepId: "workbook", summary: "Write the workbook", status: "approved", approvedBy: "reviewer" }],
            ledger: [{ type: "run.completed" }],
            verified: true,
          };
        }
        return null;
      },
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<FlowRunPanel tab={{ id: "flow-run:run_panel", type: "flow-run", label: "Close report run", runId: "run_panel", flowName: "close-report", status: "ok" }} onClose={() => undefined} sessionId={sessionId} workspaceRoot="/tmp/workspace" />);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(container.textContent).toContain("close-report");
      expect(container.textContent).toContain("Write the workbook");
      expect(container.textContent).toContain("Sources and documents");
      expect(container.textContent).toContain("1 added");
      expect(container.textContent).toContain("report.xlsx");
      expect(container.textContent).toContain("verified");
      expect(container.textContent).toContain("run_panel");
      expect(container.textContent).toContain("Status ok");
      // The ledger verdict stays visible; only the hashes and step receipts sit under Technical details.
      const ledger = container.querySelector("[data-flow-ledger-line]");
      expect(ledger?.textContent).toContain("Ledger verified");
      expect(ledger?.closest("[data-flow-technical]")).toBeNull();
      // Whether a result was recomputed or reused is visible without opening the hashes.
      const summary = container.querySelector("[data-flow-step-summary]");
      expect(summary?.textContent).toContain("2 steps, 0 from cache");
      expect(summary?.closest("[data-flow-technical]")).toBeNull();
      expect(container.textContent).not.toContain("Your flows");

      const open = [...container.querySelectorAll("button")].find((button) => button.textContent === "Open");
      expect(open).toBeTruthy();
      await act(async () => {
        open?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const tab = usePanelTabStore.getState().sessions[sessionId]?.tabs.find((entry) => entry.type === "artifact");
      expect(tab).toMatchObject({ type: "artifact", label: "report.xlsx", preview: "sheet", target: { source: "local" } });
      expect(useUiStateStore.getState().sidePanelState[sessionId]).toBe("panel");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      usePanelTabStore.getState().clearSession(sessionId);
      useUiStateStore.getState().setSidePanelState(sessionId, null);
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });

  test("a missing local artifact falls back to Reveal", async () => {
    const sessionId = "ses_run_missing";
    const calls: string[] = [];
    usePanelTabStore.getState().clearSession(sessionId);
    useUiStateStore.getState().setSidePanelState(sessionId, null);
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string, path?: string) => {
        calls.push(`${command}:${path ?? ""}`);
        if (command === "financeFlowEvidence") return { run: { runId: "run_missing", flowId: "close-report", flowVersion: 1, runHash: "a".repeat(64), status: "ok", outputs: { workbook: { path: "/tmp/missing.xlsx" } } }, approvals: [], ledger: [], verified: true };
        if (command === "financeArtifactStat") return { exists: false, isFile: false, size: 0, updatedAt: null };
        return null;
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<FlowRunPanel tab={{ id: "flow-run:run_missing", type: "flow-run", label: "Close report run", runId: "run_missing", flowName: "close-report", status: "ok" }} onClose={() => undefined} sessionId={sessionId} workspaceRoot="/tmp/workspace" />);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const open = [...container.querySelectorAll("button")].find((button) => button.textContent === "Open");
      expect(open).toBeTruthy();
      await act(async () => {
        open?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(calls.some((call) => call.startsWith("financeFlowRevealArtifact:/tmp/missing.xlsx"))).toBe(true);
      expect(usePanelTabStore.getState().sessions[sessionId]?.tabs ?? []).toHaveLength(0);
      expect(useUiStateStore.getState().sidePanelState[sessionId] ?? null).toBeNull();
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      usePanelTabStore.getState().clearSession(sessionId);
      useUiStateStore.getState().setSidePanelState(sessionId, null);
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});
