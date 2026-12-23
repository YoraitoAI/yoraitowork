import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

import { ConnectorsPage } from "../src/react-app/domains/finance-flows/connectors-page";
import { FinanceFlowsPage } from "../src/react-app/domains/finance-flows/finance-flows-page";
import { connectorsSidebarProps, flowsSidebarProps } from "../src/react-app/domains/finance-flows/flows-sidebar-props";
import { connectorDefinitions } from "../src/finance/connectors/credentials";
import { connectorSetup } from "../src/finance/connectors/setup-steps";

// react-dom is loaded after the DOM exists, so its input events reach React (as in credential-prompt.test.tsx).
let createRoot: typeof import("react-dom/client")["createRoot"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

type Call = { command: string; args: unknown[] };

function install(calls: Call[], configured: string[] = ["tally"]) {
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    invokeDesktop: async (command: string, ...args: unknown[]) => {
      calls.push({ command, args });
      if (command === "financeConnectorList") {
        return connectorDefinitions.map((d) => ({ id: d.id, configured: configured.includes(d.id), values: {}, secrets: {} }));
      }
      if (command === "financeCapabilityList") {
        return [
          { id: "source.duckdb", label: "DuckDB tables", kind: "source", description: "Query local tables.", canOcr: false, configured: true, localOnly: true },
          { id: "op.sum", label: "Sum", kind: "operation", description: "", canOcr: false, configured: true, localOnly: true },
        ];
      }
      if (command === "financeConnectorOAuth") return { ok: true };
      if (command === "financeConnectorHealth") return { ok: true, latencyMs: 42 };
      // What the Flows page loads.
      if (["financeFlowList", "financeFlowDrafts", "financeFlowRuns", "financeFlowApprovals", "financeDecisionList", "financeScheduleList",
        "financeDataSnapshotList", "financeSourceList", "financeSourceWatchList"].includes(command)) return [];
      if (command === "financeLocalActor") return { username: "me", id: "me", roles: ["admin"] };
      if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
      if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
      return null;
    },
  };
}

async function render(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(node); await new Promise((resolve) => setTimeout(resolve, 30)); });
  return {
    container,
    done: async () => {
      await act(async () => { root.unmount(); await new Promise((resolve) => setTimeout(resolve, 20)); });
      container.remove();
      delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
    },
  };
}

const button = (scope: Element, label: string) =>
  [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

function type(input: HTMLInputElement, value: string) {
  input.focus();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Connectors page", () => {
  test("lists every connector with how to set it up and whether it is connected", async () => {
    const calls: Call[] = [];
    install(calls);
    const { container, done } = await render(<ConnectorsPage />);
    const rows = [...container.querySelectorAll("[data-connector]")].map((row) => row.getAttribute("data-connector"));
    expect(rows).toEqual(connectorDefinitions.map((d) => d.id));
    for (const label of ["QuickBooks Online", "Gusto", "Bank feed (Plaid)", "Avalara", "Tally", "Dynamics 365 Business Central", "Google", "Microsoft"]) {
      expect(container.textContent).toContain(label);
    }
    expect(container.querySelector("[data-connectors-count]")?.textContent).toBe(`1 of ${connectorDefinitions.length} connected`);
    expect(container.querySelector("[data-connector='tally'] [data-connector-status]")?.getAttribute("data-connector-status")).toBe("connected");
    expect(container.querySelector("[data-connector='quickbooks'] [data-connector-status]")?.textContent).toBe("Not set up");
    const steps = [...container.querySelectorAll("[data-connector='tally'] [data-connector-steps] li")].map((li) => li.textContent);
    expect(steps).toEqual(connectorSetup.tally.steps);
    // Data sources on this computer; operations are not connectors.
    expect(container.querySelector("[data-connector-sources]")?.textContent).toContain("DuckDB tables");
    expect(container.querySelector("[data-connector-sources]")?.textContent).not.toContain("Sum");
    await done();
  });

  test("Connect with browser sends the app keys typed on the page, so they need not be saved first", async () => {
    const calls: Call[] = [];
    install(calls, []);
    const { container, done } = await render(<ConnectorsPage />);
    const row = container.querySelector("[data-connector='quickbooks']") as HTMLDetailsElement;
    await act(async () => { row.open = true; });
    await act(async () => { type(row.querySelector<HTMLInputElement>("#connector-quickbooks-clientId")!, "my-client"); });
    await act(async () => { type(row.querySelector<HTMLInputElement>("#connector-quickbooks-clientSecret")!, "my-secret"); });
    expect(row.querySelector<HTMLInputElement>("#connector-quickbooks-clientId")?.value).toBe("my-client");
    await act(async () => { button(row, "Connect with browser")?.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    const oauth = calls.find((call) => call.command === "financeConnectorOAuth");
    expect(oauth?.args).toEqual(["quickbooks", { clientId: "my-client", clientSecret: "my-secret" }]);
    expect(calls.some((call) => call.command === "financeConnectorSave")).toBe(false);
    // No browser sign-in for a connector that has none.
    expect(button(container.querySelector("[data-connector='tally']")!, "Connect with browser")).toBeUndefined();
    await done();
  });

  test("a sign-in that never comes back can be cancelled, and the page is usable again", async () => {
    const calls: Call[] = [];
    install(calls, []);
    const bridge = (window as unknown as { __OPENWORK_ELECTRON__: { invokeDesktop: (command: string, ...args: unknown[]) => Promise<unknown> } }).__OPENWORK_ELECTRON__;
    const answer = bridge.invokeDesktop;
    let stop: (error: Error) => void = () => undefined;
    bridge.invokeDesktop = async (command, ...args) => {
      if (command === "financeConnectorOAuth") return new Promise((_resolve, reject) => { stop = reject; });
      if (command === "financeConnectorOAuthCancel") { calls.push({ command, args }); stop(new Error("Sign-in cancelled.")); return { ok: true, cancelled: true }; }
      return answer(command, ...args);
    };
    const { container, done } = await render(<ConnectorsPage />);
    const row = container.querySelector("[data-connector='quickbooks']")!;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    await act(async () => { button(row, "Connect with browser")?.click(); await settle(); });
    expect(row.querySelector("[data-connector-signing-in]")?.textContent).toContain("Finish signing in to QuickBooks Online in your browser");
    expect(button(row, "Connect with browser")?.disabled).toBe(true);
    await act(async () => { button(row, "Cancel sign-in")?.click(); await settle(); });
    expect(calls.find((call) => call.command === "financeConnectorOAuthCancel")?.args).toEqual(["quickbooks"]);
    expect(row.querySelector("[data-connector-signing-in]")).toBeNull();
    expect(button(row, "Connect with browser")?.disabled).toBe(false);
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(container.textContent).toContain("QuickBooks Online sign-in cancelled.");
    await done();
  });

  test("own app keys show the redirect URI to register", async () => {
    install([], []);
    const { container, done } = await render(<ConnectorsPage />);
    expect(container.querySelector("[data-connector='quickbooks'] [data-connector-redirect-uri] code")?.textContent).toBe("http://localhost:8766/callback");
    expect(container.querySelector("[data-connector='google'] [data-connector-redirect-uri]")).toBeNull();
    await done();
  });

  test("Check reports how long the connector took to answer", async () => {
    const calls: Call[] = [];
    install(calls);
    const { container, done } = await render(<ConnectorsPage />);
    const row = container.querySelector("[data-connector='tally']")!;
    await act(async () => { button(row, "Check")?.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(row.querySelector("[data-connector-health]")?.textContent).toBe("Reachable · 42 ms");
    await done();
  });

  test("every connector has setup steps", () => {
    for (const definition of connectorDefinitions) {
      expect(connectorSetup[definition.id].steps.length).toBeGreaterThan(1);
    }
  });
});

describe("Flows and the Connectors page", () => {
  test("with a Connectors page, Flows links to it instead of listing connectors", async () => {
    install([]);
    let opened = 0;
    const { container, done } = await render(<FinanceFlowsPage onOpenConnectors={() => { opened += 1; }} />);
    expect(container.querySelector("[data-finance-connectors]")).toBeNull();
    expect(container.querySelector("[data-flow-capabilities]")).toBeNull();
    const link = container.querySelector("[data-flow-connectors-link]");
    expect(link).toBeTruthy();
    await act(async () => { button(link!, "Open Connectors")?.click(); });
    expect(opened).toBe(1);
    await done();
  });

  test("without one, Flows keeps its connector lists", async () => {
    install([]);
    const { container, done } = await render(<FinanceFlowsPage />);
    expect(container.querySelector("[data-finance-connectors]")).toBeTruthy();
    expect(container.querySelector("[data-flow-capabilities]")).toBeTruthy();
    expect(container.querySelector("[data-flow-connectors-link]")).toBeNull();
    await done();
  });

  test("the sidebar's Connectors entry exists only in YoraitoWork, like Flows", () => {
    const open = () => undefined;
    expect(connectorsSidebarProps(true, open, true)).toEqual({ connectorsActive: true, onOpenConnectors: open });
    expect(connectorsSidebarProps(true, open, false)).toEqual({});
    expect(flowsSidebarProps(false, open, true)).toEqual({ flowsActive: false, onOpenFlows: open });
  });
});
