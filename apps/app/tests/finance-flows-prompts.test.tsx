import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after;
// otherwise typed input never reaches React.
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

type Call = { command: string; args: unknown[] };

async function mount(calls: Call[]) {
  // The desktop shell ignores window.prompt; any use of it would silently do nothing.
  (window as unknown as { prompt: () => string | null }).prompt = () => { throw new Error("window.prompt must not be used"); };
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    invokeDesktop: async (command: string, ...args: unknown[]) => {
      calls.push({ command, args });
      if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeConnectorList", "financeFlowRuns", "financeFlowApprovals"].includes(command)) return [];
      if (command === "financeFlowList") return [];
      if (command === "financeLocalActor") return { username: "preparer", id: "preparer", roles: ["admin", "preparer", "reviewer"] };
      if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
      if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
      if (command === "financeClientCreate") { const input = args[0] as { name: string; baseCurrency: string }; return { id: "example-co", name: input.name, baseCurrency: input.baseCurrency }; }
      return null;
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceFlowsPage />); await new Promise((resolve) => setTimeout(resolve, 20)); });
  return { container, done: () => act(async () => root.unmount()) };
}

async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (label: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = (target: Element | undefined) => act(async () => { target?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 40)); });
const field = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLTextAreaElement | null;
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? "";

describe("flows page: dialogs instead of window.prompt (the desktop app ignores window.prompt)", () => {
  test("New client opens a dialog, and Create company makes the company and switches to it", async () => {
    const calls: Call[] = [];
    const { container, done } = await mount(calls);
    try {
      await click(button("New client"));
      expect(field("Company name")).toBeTruthy();
      expect(field("Currency")?.value).toBe("USD");
      await type(field("Company name")!, "Example Co");
      await click(button("Create company"));
      expect(calls.find((call) => call.command === "financeClientCreate")?.args[0]).toEqual({ name: "Example Co", baseCurrency: "USD" });
      expect(calls.some((call) => call.command === "financeClientSetActive" && call.args[0] === "example-co")).toBe(true);
      expect(document.querySelector("[data-prompt-dialog]")).toBeNull();
      expect(container.textContent).toContain("Created and switched to Example Co.");
    } finally { await done(); }
  });

  test("a company needs a name and a three-letter currency; nothing is created otherwise", async () => {
    const calls: Call[] = [];
    const { done } = await mount(calls);
    try {
      await click(button("New client"));
      await click(button("Create company"));
      expect(alertText()).toContain("Company name is required.");
      await type(field("Company name")!, "Example Co");
      await type(field("Currency")!, "DOLLARS");
      await click(button("Create company"));
      expect(alertText()).toContain("three-letter code");
      expect(calls.some((call) => call.command === "financeClientCreate")).toBe(false);
      await click(button("Cancel"));
      expect(document.querySelector("[data-prompt-dialog]")).toBeNull();
    } finally { await done(); }
  });

  test("Escape closes the dialog without creating anything", async () => {
    const calls: Call[] = [];
    const { done } = await mount(calls);
    try {
      await click(button("New client"));
      expect(document.querySelector("[data-prompt-dialog]")).toBeTruthy();
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(document.querySelector("[data-prompt-dialog]")).toBeNull();
      expect(calls.some((call) => call.command === "financeClientCreate")).toBe(false);
    } finally { await done(); }
  });
});
