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
  test("shows run evidence and opens a workspace output as an artifact tab", async () => {
    const sessionId = "ses_run_panel";
    usePanelTabStore.getState().clearSession(sessionId);
    useUiStateStore.getState().setSidePanelState(sessionId, null);
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
      invokeDesktop: async (command: string) => {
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
              steps: [{ stepId: "workbook", op: "workbook.write", mode: "executed", inputHash: "b".repeat(64), outputHash: "c".repeat(64), startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:01.000Z" }],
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
      expect(container.textContent).toContain("report.xlsx");
      expect(container.textContent).toContain("verified");

      const open = [...container.querySelectorAll("button")].find((button) => button.textContent === "Open");
      expect(open).toBeTruthy();
      await act(async () => {
        open?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const tab = usePanelTabStore.getState().sessions[sessionId]?.tabs.find((entry) => entry.type === "artifact");
      expect(tab).toMatchObject({ type: "artifact", label: "report.xlsx", preview: "sheet" });
      expect(useUiStateStore.getState().sidePanelState[sessionId]).toBe("panel");
    } finally {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 50)); });
      container.remove();
      usePanelTabStore.getState().clearSession(sessionId);
      useUiStateStore.getState().setSidePanelState(sessionId, null);
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    }
  });
});
