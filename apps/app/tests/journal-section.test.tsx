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

async function mount(roles: string[] | undefined) {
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
  test("a new entry starts in the client's currency and follows a change of client, but keeps one that was typed", async () => {
    install({ financeJournalList: () => [] }, calls);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const show = (currency?: string) => act(async () => { root.render(<JournalSection roles={["preparer"]} currency={currency} />); await new Promise((resolve) => setTimeout(resolve, 10)); });
    const value = () => field(container, '[data-field="currency"]').value;
    await show(undefined);
    expect(value()).toBe("USD");
    await show("INR");
    expect(value()).toBe("INR");
    await show("EUR");
    expect(value()).toBe("EUR");
    await type(field(container, '[data-field="currency"]'), "GBP");
    await show("INR");
    expect(value()).toBe("GBP");
    await act(async () => root.unmount());
  });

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

  test("while the user's roles are still loading, nothing is said about roles and Send waits", async () => {
    install({ financeJournalList: () => [] }, calls);
    const { container, unmount } = await mount(undefined);
    expect(button(container, "Send for review").disabled).toBe(true);
    expect(container.textContent).not.toContain("does not have the preparer role");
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
    const { JOURNAL_SUGGESTION_TITLE } = await import("../src/react-app/domains/session/chat/journal-suggestion");
    expect(JOURNAL_SUGGESTION_TITLE).toBe("Prepare a journal");
    const { readDesktopDistributionInfo } = await import("../src/app/lib/desktop");
    expect(readDesktopDistributionInfo().flavor).toBe("yoraito");
  });
});

describe("a QuickBooks recategorisation in the entries list", () => {
  const plan = {
    entity: "Purchase", id: "p-1", syncToken: "3", txnDate: "2026-02-10", totalAmt: 1150,
    changes: [
      { lineId: "1", amount: 1000, description: "Figma", fromAccountId: "60", fromAccountName: "Uncategorized Expense", toAccountId: "61", toAccountName: "Operating:Software" },
      { lineId: "2", amount: 150, fromAccountId: "60", fromAccountName: "Uncategorized Expense", toAccountId: "62", toAccountName: "Operating:Travel" },
    ],
  };
  const proposal = (status: string) => ({ id: "apr_rc", summary: "Recategorise 2 lines on Purchase p-1", status, proposedBy: "agent", payloadHash: "a".repeat(64), action: "quickbooks.recategorize", payload: { plan } });

  test("shows every line with its amount and both accounts, so the approver sees all of it", async () => {
    install({ financeJournalList: () => [proposal("pending")] }, calls);
    const view = await mount(["reviewer"]);
    const row = view.container.querySelector('[data-journal-proposal="apr_rc"]') as HTMLElement;
    expect(row.querySelector("[data-recategorization]")?.textContent).toContain("Purchase p-1 · 2026-02-10 · total 1,150.00");
    const first = row.querySelector('[data-recategorization-line="1"]')!.textContent!;
    expect(first).toContain("Figma");
    expect(first).toContain("1,000.00");
    expect(first).toContain("Uncategorized Expense → Operating:Software");
    expect(row.querySelector('[data-recategorization-line="2"]')!.textContent).toContain("Operating:Travel");
    expect(button(row, "Approve")).toBeDefined();
    await view.unmount();
  });

  test("once approved it says where the change is made, and offers no Commit", async () => {
    install({ financeJournalList: () => [proposal("approved")] }, calls);
    const view = await mount(["preparer"]);
    const row = view.container.querySelector('[data-journal-proposal="apr_rc"]') as HTMLElement;
    expect(row.textContent).toContain("QuickBooks is changed when the flow's apply step runs");
    expect(button(row, "Commit")).toBeUndefined();
    await view.unmount();
  });

  test("a malformed plan shows nothing extra rather than a guess", async () => {
    const broken = { ...proposal("pending"), payload: { plan: { entity: "Purchase", id: "p-1", totalAmt: 1, changes: [{ lineId: "1", amount: 1 }] } } };
    install({ financeJournalList: () => [broken] }, calls);
    const view = await mount(["reviewer"]);
    expect(view.container.querySelector("[data-recategorization]")).toBeNull();
    await view.unmount();
  });
});
