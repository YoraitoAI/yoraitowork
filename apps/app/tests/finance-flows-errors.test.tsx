import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let FinanceFlowsPage: typeof import("../src/react-app/domains/finance-flows/finance-flows-page")["FinanceFlowsPage"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  FinanceFlowsPage = (await import("../src/react-app/domains/finance-flows/finance-flows-page")).FinanceFlowsPage;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

const WRAP = "Error invoking remote method 'openwork:desktop': Error: ";

async function mount(handlers: Record<string, (...args: unknown[]) => unknown>) {
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    invokeDesktop: async (command: string, ...args: unknown[]) => {
      if (handlers[command]) return handlers[command](...args);
      if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeConnectorList", "financeFlowRuns", "financeFlowList"].includes(command)) return [];
      if (command === "financeLocalActor") return { username: "reviewer", id: "reviewer", roles: ["admin", "preparer", "reviewer"] };
      if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
      if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
      if (command === "financeFlowApprovals") return [];
      return null;
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceFlowsPage />); await new Promise((resolve) => setTimeout(resolve, 20)); });
  return { container, done: () => act(async () => root.unmount()) };
}

async function typeInto(area: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const draftButton = () => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === "Draft locally") as HTMLButtonElement;
const localSection = () => [...document.querySelectorAll("section")].find((candidate) => candidate.textContent?.includes("Draft with a local model")) as HTMLElement;
const clickDraft = async (container: HTMLElement) => {
  await typeInto(localSection().querySelector("textarea") as HTMLTextAreaElement, "Total the debits and credits of a trial balance, then write a report after approval.");
  await act(async () => { draftButton().dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 40)); });
  return container.querySelector("[data-flow-error]");
};

describe("flows page: a failed action says so in plain words, where it can be seen", () => {
  test("a draft the local model got wrong is explained, without the Electron wrapper", async () => {
    const { container, done } = await mount({
      financeFlowLocalDraft: () => { throw new Error(`${WRAP}The local model flow failed validation: approve: unknown input or step: steps.totalDebit; writeReport: unknown input or step: inputs.outputPath`); },
    });
    try {
      const banner = await clickDraft(container);
      const text = banner?.textContent ?? "";
      expect(text).not.toContain("Error invoking remote method");
      expect(text).toContain("The local model's draft could not be used");
      expect(text).toContain("larger model");
      expect(text).toContain("unknown input or step: steps.totalDebit");
      // The banner stays in view while the long page is scrolled.
      expect(banner?.className).toContain("sticky");
      expect(banner?.getAttribute("role")).toBe("alert");
    } finally { await done(); }
  });

  test("an unreachable local model points to Ollama", async () => {
    const { container, done } = await mount({ financeFlowLocalDraft: () => { throw new Error(`${WRAP}connect ECONNREFUSED 127.0.0.1:11434`); } });
    try {
      const text = (await clickDraft(container))?.textContent ?? "";
      expect(text).toContain("Could not reach the local model at http://127.0.0.1:11434");
      expect(text).toContain("under Ollama in Settings");
    } finally { await done(); }
  });

  test("while the local model works, the page says so", async () => {
    let release: (value: unknown) => void = () => undefined;
    const { container, done } = await mount({ financeFlowLocalDraft: () => new Promise((resolve) => { release = resolve; }) });
    try {
      await clickDraft(container);
      const message = container.querySelector("[data-flow-message]");
      expect(message?.textContent).toContain("Asking the local model");
      expect(draftButton().disabled).toBe(true);
      await act(async () => { release({ flow: { id: "x", name: "X", version: 1, steps: [] } }); await new Promise((resolve) => setTimeout(resolve, 40)); });
      expect(container.querySelector("[data-flow-message]")?.textContent).toContain("Local model draft created");
    } finally { await done(); }
  });

  test("other actions also show only the plain message", async () => {
    const { container, done } = await mount({
      financeFlowApprovals: () => [{ id: "fap_1", runId: "run_1", stepId: "release", action: "release", summary: "Release the report", payloadHash: "b".repeat(64), status: "pending", proposedAt: "2026-11-01T00:00:00.000Z" }],
      financeFlowApprove: () => { throw new Error(`${WRAP}The proposer cannot approve their own action.`); },
    });
    try {
      const approve = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes("Approve")) as HTMLButtonElement;
      await act(async () => { approve.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 40)); });
      expect(container.querySelector("[data-flow-error]")?.textContent).toBe("The proposer cannot approve their own action.");
    } finally { await done(); }
  });
});
