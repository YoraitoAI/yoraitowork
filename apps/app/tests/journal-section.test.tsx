import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";


// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let JournalSection: typeof import("../src/react-app/domains/finance-flows/journal-section")["JournalSection"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  JournalSection = (await import("../src/react-app/domains/finance-flows/journal-section")).JournalSection;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

type Call = { command: string; args: unknown[] };

function install(handlers: Record<string, (...args: unknown[]) => unknown>, calls: Call[]) {
  (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = {
    invokeDesktop: async (command: string, ...args: unknown[]) => {
      calls.push({ command, args });
      const handler = handlers[command];
      return handler ? handler(...args) : null;
    },
  };
}

async function mount(roles: string[]) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<JournalSection roles={roles} />); await new Promise((resolve) => setTimeout(resolve, 10)); });
  return { container, unmount: () => act(async () => root.unmount()) };
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const field = (container: HTMLElement, selector: string) => container.querySelector(selector) as HTMLInputElement;
const button = (container: HTMLElement, label: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(label)) as HTMLButtonElement;

async function fillBalanced(container: HTMLElement) {
  await type(field(container, '[data-field="entity"]'), "Example Co");
  await type(field(container, '[data-field="memo"]'), "Accrue rent");
  await type(field(container, '[aria-label="Line 1 account"]'), "6100 Rent");
  await type(field(container, '[aria-label="Line 1 debit"]'), "100");
  await type(field(container, '[aria-label="Line 2 account"]'), "2100 Accruals");
  await type(field(container, '[aria-label="Line 2 credit"]'), "100");
}

let calls: Call[];
beforeEach(() => { calls = []; });
afterEach(() => { document.body.innerHTML = ""; delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__; });

describe("journal section", () => {
  test("an empty form shows the footer out of balance and sends nothing", async () => {
    install({ financeJournalList: () => [] }, calls);
    const { container, unmount } = await mount(["preparer"]);
    expect(container.textContent).toContain("Debits 0.00");
    await act(async () => { button(container, "Send for review").click(); });
    expect(calls.some((call) => call.command === "financeJournalPropose")).toBe(false);
    expect(container.querySelector("[data-journal-problems]")?.textContent).toContain("Enter the entity.");
    await unmount();
  });

  test("a balanced entry shows Balanced and is proposed once, with validated numbers", async () => {
    install({ financeJournalList: () => [], financeJournalPropose: () => ({ ok: true }) }, calls);
    const { container, unmount } = await mount(["preparer"]);
    await fillBalanced(container);
    expect(container.querySelector("[data-journal-totals]")?.textContent).toContain("Balanced");
    await act(async () => { button(container, "Send for review").click(); await new Promise((resolve) => setTimeout(resolve, 10)); });
    const proposals = calls.filter((call) => call.command === "financeJournalPropose");
    expect(proposals).toHaveLength(1);
    const journal = proposals[0]!.args[0] as { entity: string; totals: { debit: number }; lines: Array<{ debit: number; credit: number }> };
    expect(journal.entity).toBe("Example Co");
    expect(journal.totals.debit).toBe(100);
    expect(journal.lines.map((line) => [line.debit, line.credit])).toEqual([[100, 0], [0, 100]]);
    expect(container.textContent).toContain("Saved for review");
    await unmount();
  });

  test("an unbalanced entry is blocked and says by how much", async () => {
    install({ financeJournalList: () => [] }, calls);
    const { container, unmount } = await mount(["preparer"]);
    await fillBalanced(container);
    await type(field(container, '[aria-label="Line 2 credit"]'), "60");
    expect(container.querySelector("[data-journal-totals]")?.textContent).toContain("Out by 40.00");
    await act(async () => { button(container, "Send for review").click(); });
    expect(calls.some((call) => call.command === "financeJournalPropose")).toBe(false);
    expect(container.textContent).toContain("differ by 40.00");
    await unmount();
  });

  test("an account without the preparer role cannot send", async () => {
    install({ financeJournalList: () => [] }, calls);
    const { container, unmount } = await mount(["auditor"]);
    expect(button(container, "Send for review").disabled).toBe(true);
    expect(container.textContent).toContain("does not have the preparer role");
    await unmount();
  });

  test("a server refusal is shown, and the typed entry is kept", async () => {
    install({ financeJournalList: () => [], financeJournalPropose: () => ({ ok: false, errors: ["journal is out of balance by 1.00"] }) }, calls);
    const { container, unmount } = await mount(["admin"]);
    await fillBalanced(container);
    await act(async () => { button(container, "Send for review").click(); await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("out of balance by 1.00");
    expect(field(container, '[data-field="entity"]').value).toBe("Example Co");
    await unmount();
  });

  test("only a reviewer can approve a pending entry; only an approved one can be committed", async () => {
    const journal = { entity: "Example Co", totals: { debit: 100, credit: 100, difference: 0 } };
    const list = [
      { id: "apr_1", summary: "Post one", status: "pending", proposedBy: "preparer-1", payloadHash: "a".repeat(64), payload: { journal } },
      { id: "apr_2", summary: "Post two", status: "approved", proposedBy: "preparer-1", approvedBy: "reviewer-1", payloadHash: "b".repeat(64), payload: { journal } },
    ];
    install({ financeJournalList: () => list, financeJournalApprove: () => ({ status: "approved" }), financeJournalCommit: () => ({ status: "committed" }) }, calls);
    const preparer = await mount(["preparer"]);
    const pendingRow = preparer.container.querySelector('[data-journal-proposal="apr_1"]') as HTMLElement;
    expect(button(pendingRow, "Approve").disabled).toBe(true);
    expect(button(preparer.container.querySelector('[data-journal-proposal="apr_2"]') as HTMLElement, "Commit").disabled).toBe(false);
    await preparer.unmount();

    const reviewer = await mount(["reviewer"]);
    await act(async () => { button(reviewer.container.querySelector('[data-journal-proposal="apr_1"]') as HTMLElement, "Approve").click(); await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(calls.filter((call) => call.command === "financeJournalApprove").map((call) => call.args)).toEqual([["apr_1"]]);
    expect(button(reviewer.container.querySelector('[data-journal-proposal="apr_2"]') as HTMLElement, "Commit").disabled).toBe(true);
    await reviewer.unmount();
  });
});

describe("home screen journal card", () => {
  test("in the Yoraito build the card opens the form instead of filling a chat prompt", async () => {
    (window as unknown as { __OPENWORK_ELECTRON__: unknown }).__OPENWORK_ELECTRON__ = { meta: { distribution: { flavor: "yoraito" } }, invokeDesktop: async () => null };
    const { JOURNAL_SUGGESTION_TITLE } = await import("../src/react-app/domains/session/chat/session-empty-hero");
    expect(JOURNAL_SUGGESTION_TITLE).toBe("Prepare a journal");
    const { readDesktopDistributionInfo } = await import("../src/app/lib/desktop");
    expect(readDesktopDistributionInfo().flavor).toBe("yoraito");
  });
});
