import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ArtifactSpreadsheetEditor } from "../src/react-app/domains/session/artifacts/artifact-spreadsheet-editor";
import { reportStatementsTool } from "../src/finance/operations/statements";

beforeAll(() => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

/** An invented two-statement pack written by the real tool, so the sheets are what the product produces. */
async function pack(): Promise<ArrayBuffer> {
  const dir = mkdtempSync(join(tmpdir(), "sheet-view-"));
  try {
    const path = join(dir, "pack.xlsx");
    await reportStatementsTool.run({
      path, title: "Pack", entity: "Example Co", period: "Q1",
      statements: [
        { title: "Balances", columns: ["Debit", "Credit"], rows: [{ label: "Alpha", values: [1000.5, null], style: "normal", indent: 0 }, { label: "Beta", values: [null, 1000.5], style: "normal", indent: 0 }] },
        { title: "Results", columns: ["Amount"], rows: [{ label: "Net", values: [250], style: "total", indent: 0 }] },
      ],
    } as never, {} as never);
    const bytes = readFileSync(path);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function mount(content: { kind: "binary"; data: ArrayBuffer } | { kind: "text"; data: string }, name: string, onOpenExternally?: () => void) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}><ArtifactSpreadsheetEditor name={name} content={content} onSave={() => undefined} onOpenExternally={onOpenExternally} /></QueryClientProvider>);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
  return { container, unmount: async () => { await act(async () => { root.unmount(); }); container.remove(); } };
}

describe("spreadsheet view", () => {
  test("a workbook with several sheets shows sheet tabs, is read-only, and switches sheets", async () => {
    let opened = 0;
    const view = await mount({ kind: "binary", data: await pack() }, "pack.xlsx", () => { opened += 1; });
    try {
      const tabs = [...view.container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
      expect(tabs.length).toBeGreaterThan(2);
      expect(tabs).toContain("Balances");
      expect(tabs).toContain("Results");
      // It says why, and offers the way out.
      expect(view.container.querySelector("[data-sheet-readonly]")?.textContent).toMatch(/has [0-9]+ sheets, and saving here would drop all but one/);
      const external = [...view.container.querySelectorAll("button")].find((button) => button.textContent === "Open in spreadsheet app");
      await act(async () => { external?.click(); });
      expect(opened).toBe(1);
      expect(view.container.querySelector("input")?.hasAttribute("readonly")).toBe(true);

      const results = [...view.container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Results") as HTMLElement;
      await act(async () => { results.click(); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
      const values = [...view.container.querySelectorAll("input")].map((input) => (input as HTMLInputElement).value);
      expect(values).toContain("Net");
      expect(values).not.toContain("Alpha");
    } finally { await view.unmount(); }
  });

  test("shows row numbers and column letters, and right-aligns amounts", async () => {
    const view = await mount({ kind: "text", data: "Item,Amount\nWidget,\"1,200.50\"\nGadget,(40.00)\n" }, "list.csv");
    try {
      expect(view.container.querySelector('[data-testid="sheet-tabs"]')).toBeNull();
      const letters = [...view.container.querySelectorAll('thead th[scope="col"]')].map((th) => th.textContent);
      expect(letters).toEqual(["A", "B"]);
      const rowNumbers = [...view.container.querySelectorAll('tbody th[scope="row"]')].map((th) => th.textContent);
      expect(rowNumbers).toEqual(["1", "2", "3"]);
      const inputs = [...view.container.querySelectorAll("input")] as HTMLInputElement[];
      const byValue = (value: string) => inputs.find((input) => input.value === value);
      expect(byValue("1,200.50")?.className).toContain("text-right");
      expect(byValue("(40.00)")?.className).toContain("text-right");
      expect(byValue("Widget")?.className).not.toContain("text-right");
      expect(view.container.textContent).not.toContain("Read-only");
    } finally { await view.unmount(); }
  });
});
