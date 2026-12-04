import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let FinanceFlowsPage: typeof import("../src/react-app/domains/finance-flows/finance-flows-page")["FinanceFlowsPage"];
let shortWhen: typeof import("../src/react-app/domains/finance-flows/flows-overview")["shortWhen"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  FinanceFlowsPage = (await import("../src/react-app/domains/finance-flows/finance-flows-page")).FinanceFlowsPage;
  shortWhen = (await import("../src/react-app/domains/finance-flows/flows-overview")).shortWhen;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

type Call = { command: string; args: unknown[] };

const FLOW = {
  id: "monthly-billing-run",
  name: "Monthly billing run",
  version: 2,
  pack: "billing",
  frozenHash: "e60c87ae4b313d23ebcb29579bda7797ee3bbc186e97c9dd0962868f3b9c349c",
  inputSlots: [
    { name: "usage", label: "Usage file", required: true },
    { name: "report", label: "Report", required: true },
    { name: "note", label: "Note", required: false, kind: "text" },
  ],
};
const PENDING = { id: "appr-1", runId: "run_pending_1", stepId: "write", action: "artifact.write", summary: "Write the October billing report", payloadHash: "ab12cd34ef56ab12cd34ef56ab12cd34", status: "pending" };
const APPROVED = { id: "appr-2", runId: "run_approved_2", stepId: "write", action: "artifact.write", summary: "Write the November billing report", payloadHash: "ff", status: "approved", approvedBy: "Demo Accountant" };
const RUN_OK = { runId: "run_ok_3", flowId: "monthly-billing-run", flowVersion: 2, finishedAt: "2026-11-10T16:42:00Z", runHash: "9f8e7d6c5b4a39281716151413121110", status: "ok" };
const RUN_BAD = { runId: "run_bad_4", flowId: "monthly-billing-run", flowVersion: 2, finishedAt: "2026-11-09T09:00:00Z", runHash: "00112233445566778899aabbccddeeff", status: "failed", error: "The usage file is missing the Units column." };

async function mount(options: { simple: boolean; roles?: string[]; empty?: boolean; picked?: string | null; flows?: unknown[] }, calls: Call[] = []) {
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    invokeDesktop: async (command: string, ...args: unknown[]) => {
      calls.push({ command, args });
      if (command === "pickFile") return options.picked ?? null;
      if (command === "financeFlowList") return options.empty ? [] : options.flows ?? [FLOW];
      if (command === "financeFlowApprovals") return options.empty ? [] : [PENDING, APPROVED];
      if (command === "financeFlowRuns") return options.empty ? [] : [RUN_OK, RUN_BAD];
      if (["financeDecisionList", "financeScheduleList", "financeFlowDrafts", "financeConnectorList"].includes(command)) return [];
      if (command === "financeLocalActor") return { username: "preparer", id: "preparer", roles: options.roles ?? ["admin", "preparer", "reviewer"] };
      if (command === "financeBrowserDemo") return { demonstration: null, tabs: [] };
      if (command === "financeClientList") return { activeId: "default", clients: [{ id: "default", name: "Default", baseCurrency: "USD", active: true }] };
      return null;
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<FinanceFlowsPage simple={options.simple} />); await new Promise((resolve) => setTimeout(resolve, 30)); });
  return { container, done: () => act(async () => { root.unmount(); container.remove(); }) };
}

const text = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const outsideDetails = (container: HTMLElement) => {
  // The page's text without anything inside a collapsed <details> that is not its summary.
  const clone = container.cloneNode(true) as HTMLElement;
  for (const details of clone.querySelectorAll("details")) for (const child of [...details.children]) if (child.tagName !== "SUMMARY") child.remove();
  return text(clone);
};

describe("the plain Flows page", () => {
  test("leads with what needs attention, then the flows, then recent runs", async () => {
    const { container, done } = await mount({ simple: true });
    const headings = [...container.querySelectorAll("h2")].map(text);
    expect(headings.slice(0, 3)).toEqual(["Needs your attention", "Your flows", "Recent runs"]);
    expect(text(container.querySelector("[data-flow-approval]"))).toContain("Write the October billing report");
    expect(text(container.querySelector("[data-flow-approved]"))).toContain("Approved by Demo Accountant");
    expect(text(container.querySelector("[data-flow-failed-run]"))).toContain("Monthly billing run did not finish");
    expect(text(container.querySelector("[data-flow-failed-run]"))).toContain("The usage file is missing the Units column.");
    await done();
  });

  test("ids, hashes and step names are not on the page until Technical details or Advanced is opened", async () => {
    const { container, done } = await mount({ simple: true });
    const visible = outsideDetails(container);
    for (const technical of ["run_pending_1", "run_ok_3", "artifact.write", "e60c87ae4b313d23", "ab12cd34ef56", "9f8e7d6c5b4a", "monthly-billing-run", "version 2"]) {
      expect(visible).not.toContain(technical);
    }
    expect(visible).toContain("Technical details");
    await done();
  });

  test("a recent run reads as a flow name, a status word and a short date", async () => {
    const { container, done } = await mount({ simple: true });
    const rows = [...container.querySelectorAll("[data-flows-recent] [data-flow-run]")];
    expect(rows).toHaveLength(2);
    const first = text(rows[0] ?? null);
    expect(first).toStartWith("Monthly billing run");
    expect(first).toContain("Finished");
    expect(first).toContain(shortWhen(RUN_OK.finishedAt));
    expect(text(rows[1] ?? null)).toContain("Failed");
    await done();
  });

  test("the drafting and data tools are under Advanced, which starts closed", async () => {
    const { container, done } = await mount({ simple: true });
    const advanced = container.querySelector<HTMLDetailsElement>("[data-flows-advanced]");
    expect(advanced).not.toBeNull();
    expect(advanced?.open).toBe(false);
    expect(advanced?.querySelector("[data-flow-snapshots]")).not.toBeNull();
    expect(advanced?.querySelector("[data-flow-schedules]")).not.toBeNull();
    expect(advanced?.querySelector("[data-local-access]")).not.toBeNull();
    // Nothing from Advanced is outside it.
    expect(container.querySelectorAll("[data-flow-snapshots]")).toHaveLength(1);
    await done();
  });

  test("the header is a title and the controls: no sentence describing the page, no actor chips", async () => {
    const { container, done } = await mount({ simple: true });
    const header = container.querySelector("header");
    expect(text(header?.querySelector("h1") ?? null)).toBe("Flows");
    expect(text(header)).not.toContain("Draft, run, inspect");
    expect(header?.querySelector("[data-local-actor]")).toBeNull();
    await done();
  });

  test("Run waits for every file, and choosing one uses the system dialog", async () => {
    const calls: Call[] = [];
    const { container, done } = await mount({ simple: true, picked: "C:\\clients\\example\\usage-2026-10.csv" }, calls);
    const row = container.querySelector("[data-flow-id]");
    const runButton = [...(row?.querySelectorAll("button") ?? [])].find((button) => text(button) === "Run");
    expect(runButton?.disabled).toBe(true);
    const choose = [...(row?.querySelectorAll("button") ?? [])].find((button) => text(button) === "Choose file");
    await act(async () => { choose?.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(calls.some((call) => call.command === "pickFile")).toBe(true);
    const input = container.querySelector<HTMLInputElement>("#flow-monthly-billing-run-usage");
    expect(input?.value).toBe("C:\\clients\\example\\usage-2026-10.csv");
    expect([...(row?.querySelectorAll("button") ?? [])].map(text)).toContain("Change (usage-2026-10.csv)");
    await done();
  });

  test("a slot saved without a kind is a file and gets the dialog; a text slot does not", async () => {
    const { container, done } = await mount({ simple: true });
    const row = container.querySelector("[data-flow-id]");
    expect([...(row?.querySelectorAll("button") ?? [])].filter((button) => text(button) === "Choose file")).toHaveLength(2);
    const note = container.querySelector<HTMLInputElement>("#flow-monthly-billing-run-note");
    expect(note).not.toBeNull();
    expect(note?.parentElement?.querySelector("button")).toBeNull();
    await done();
  });

  test("a month gets a month picker, and the results folder is not asked for: Run waits only for the files", async () => {
    const monthly = {
      ...FLOW, id: "monthly-close", name: "Monthly close",
      inputSlots: [
        { name: "ledger", label: "Ledger export", required: true, kind: "file" },
        { name: "month", label: "Month", required: true, kind: "month" },
        { name: "results", label: "Folder for the results", required: true, kind: "output" },
      ],
    };
    const { container, done } = await mount({ simple: true, flows: [monthly], picked: "C:\clients\example\ledger.xlsx" });
    const row = container.querySelector("[data-flow-id]");
    const buttons = () => [...(row?.querySelectorAll("button") ?? [])];
    expect(container.querySelector<HTMLInputElement>("#flow-monthly-close-month")?.type).toBe("month");
    const results = container.querySelector<HTMLInputElement>("#flow-monthly-close-results");
    expect(results?.placeholder).toBe("A new folder in Documents, YoraitoWork results");
    expect(buttons().map(text)).toContain("Choose another folder");
    // The file and the month are needed; the results folder is made by the run.
    await act(async () => { buttons().find((button) => text(button) === "Choose file")?.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    const month = container.querySelector<HTMLInputElement>("#flow-monthly-close-month")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(month, "2026-11");
      month.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(buttons().find((button) => text(button) === "Run")?.disabled).toBe(false);
    await done();
  });

  test("cancelling the dialog changes nothing", async () => {
    const { container, done } = await mount({ simple: true, picked: null });
    const choose = [...container.querySelectorAll("[data-flow-id] button")].find((button) => text(button) === "Choose file");
    await act(async () => { choose?.click(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(container.querySelector<HTMLInputElement>("#flow-monthly-billing-run-usage")?.value).toBe("");
    await done();
  });

  test("a person who cannot approve sees the button replaced by a reason, not removed", async () => {
    const { container, done } = await mount({ simple: true, roles: ["preparer"] });
    const approval = container.querySelector("[data-flow-approval]");
    expect([...(approval?.querySelectorAll("button") ?? [])].map(text)).not.toContain("Approve");
    expect(text(approval)).toContain("Needs a reviewer");
    await done();
  });

  test("with nothing yet, the page says what to do next and shows no attention list", async () => {
    const { container, done } = await mount({ simple: true, empty: true });
    expect(container.querySelector("[data-flows-attention]")).toBeNull();
    expect(text(container.querySelector("[data-flows-list]"))).toContain("No flows yet. Ask the assistant to build one from your files and it appears here.");
    await done();
  });
});

describe("the page everyone else sees is unchanged", () => {
  test("the old sections, in the old order, with the technical detail in view", async () => {
    const { container, done } = await mount({ simple: false });
    expect(container.querySelector("[data-flows-advanced]")).toBeNull();
    expect(container.querySelector("[data-flows-attention]")).toBeNull();
    const headings = [...container.querySelectorAll("h2")].map(text).filter((heading) => ["Snapshots", "Waiting for approval", "Exceptions", "Approved, ready to resume", "Frozen flows", "Schedules", "Decision tables", "Recent runs"].includes(heading));
    expect(headings).toEqual(["Snapshots", "Waiting for approval", "Exceptions", "Approved, ready to resume", "Frozen flows", "Schedules", "Decision tables", "Recent runs"]);
    expect(text(container)).toContain("Draft, run, inspect, and approve repeatable finance processes.");
    await done();
  });
});
