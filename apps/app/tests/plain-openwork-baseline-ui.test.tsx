import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let heroSuggestions: typeof import("../src/react-app/domains/session/chat/session-empty-hero")["heroSuggestions"];
let showFinanceQuickStart: typeof import("../src/components/chat/task-suggestions")["showFinanceQuickStart"];
let flowsSidebarProps: typeof import("../src/react-app/domains/finance-flows/flows-sidebar-props")["flowsSidebarProps"];
let defaultBrandAppName: typeof import("../src/react-app/domains/cloud/brand-theme")["defaultBrandAppName"];
let AdvancedComposerFilePickerSection: typeof import("../src/react-app/domains/settings/pages/advanced-view-sections")["AdvancedComposerFilePickerSection"];
let AdvancedFlowsPageSection: typeof import("../src/react-app/domains/settings/pages/advanced-view-sections")["AdvancedFlowsPageSection"];
let showYoraitoAdvancedSections: typeof import("../src/react-app/domains/settings/pages/advanced-view-sections")["showYoraitoAdvancedSections"];
let isYoraitoDistribution: typeof import("../src/app/lib/distribution")["isYoraitoDistribution"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  heroSuggestions = (await import("../src/react-app/domains/session/chat/session-empty-hero")).heroSuggestions;
  showFinanceQuickStart = (await import("../src/components/chat/task-suggestions")).showFinanceQuickStart;
  flowsSidebarProps = (await import("../src/react-app/domains/finance-flows/flows-sidebar-props")).flowsSidebarProps;
  defaultBrandAppName = (await import("../src/react-app/domains/cloud/brand-theme")).defaultBrandAppName;
  const sections = await import("../src/react-app/domains/settings/pages/advanced-view-sections");
  AdvancedComposerFilePickerSection = sections.AdvancedComposerFilePickerSection;
  AdvancedFlowsPageSection = sections.AdvancedFlowsPageSection;
  showYoraitoAdvancedSections = sections.showYoraitoAdvancedSections;
  isYoraitoDistribution = (await import("../src/app/lib/distribution")).isYoraitoDistribution;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

function setFlavor(flavor: string | null) {
  (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__ = flavor === null
    ? undefined
    : { meta: { distribution: { flavor, appName: "App", appIdentifier: "app", protocolScheme: "app" } } };
}

async function sectionText(flavor: string | null): Promise<string> {
  setFlavor(flavor);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<><AdvancedComposerFilePickerSection /><AdvancedFlowsPageSection /></>);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  const text = container.textContent ?? "";
  await act(async () => root.unmount());
  container.remove();
  return text;
}

const BASE_TITLES = ["Summarize my week", "Clean up a spreadsheet", "Draft a document", "Automate a web task"];

describe("plain OpenWork keeps its own screens", () => {
  test("the flavor is read from the desktop bridge", () => {
    setFlavor(null);
    expect(isYoraitoDistribution()).toBe(false);
    setFlavor("yoraito");
    expect(isYoraitoDistribution()).toBe(true);
    setFlavor(null);
  });

  test("the sidebar gets no Flows entry", () => {
    setFlavor(null);
    expect(flowsSidebarProps(false, () => undefined)).toEqual({});
  });

  test("the empty hero shows the base starter cards and no finance cards", () => {
    setFlavor(null);
    const cards = heroSuggestions();
    expect(cards.map((card) => card.title)).toEqual(BASE_TITLES);
    expect(cards.some((card) => /journal|close flow|working capital/i.test(card.title))).toBe(false);
    expect(showFinanceQuickStart(false)).toBe(false);
  });

  test("the two Advanced sections render nothing", async () => {
    const text = await sectionText(null);
    expect(text).toBe("");
    expect(showYoraitoAdvancedSections()).toBe(false);
  });

  test("the brand name default is OpenWork", () => {
    setFlavor(null);
    expect(defaultBrandAppName()).toBe("OpenWork");
  });
});

describe("the YoraitoWork build is unchanged", () => {
  test("the sidebar gets the Flows entry", () => {
    setFlavor("yoraito");
    const open = () => undefined;
    const props = flowsSidebarProps(true, open);
    expect(props.flowsActive).toBe(true);
    expect(props.onOpenFlows).toBe(open);
  });

  test("the empty hero shows the finance cards and the finance quick start shows", () => {
    setFlavor("yoraito");
    const titles = heroSuggestions().map((card) => card.title);
    expect(titles).toEqual(["Build a close flow", "Working capital", "Prepare a journal"]);
    expect(showFinanceQuickStart(false)).toBe(true);
    expect(showFinanceQuickStart(true)).toBe(false);
  });

  test("the two Advanced sections are shown", () => {
    setFlavor("yoraito");
    // Mounting them needs the full local-preferences provider, so the decision itself is checked here.
    expect(showYoraitoAdvancedSections()).toBe(true);
  });

  test("the brand name default is Yoraito", () => {
    setFlavor("yoraito");
    expect(defaultBrandAppName()).toBe("Yoraito");
  });
});
