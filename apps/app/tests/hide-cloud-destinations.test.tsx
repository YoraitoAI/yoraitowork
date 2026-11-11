import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let sidebarDestinations: typeof import("../src/react-app/shell/sidebar-destinations")["sidebarDestinations"];
let localFlag: typeof import("../src/app/lib/distribution")["localFlag"];
let showYoraitoAdvancedSections: typeof import("../src/react-app/domains/settings/pages/advanced-view-sections")["showYoraitoAdvancedSections"];
let AdvancedCloudDestinationsSection: typeof import("../src/react-app/domains/settings/pages/advanced-view-sections")["AdvancedCloudDestinationsSection"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  sidebarDestinations = (await import("../src/react-app/shell/sidebar-destinations")).sidebarDestinations;
  localFlag = (await import("../src/app/lib/distribution")).localFlag;
  showYoraitoAdvancedSections = (await import("../src/react-app/domains/settings/pages/advanced-view-sections")).showYoraitoAdvancedSections;
  AdvancedCloudDestinationsSection = (await import("../src/react-app/domains/settings/pages/advanced-view-sections")).AdvancedCloudDestinationsSection;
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

const SIGNED_OUT = { signedOutDesktopSurfaces: true, automationsEnabled: false, mcpAppsDashboardEnabled: false, signedIn: false };
const SIGNED_IN = { signedOutDesktopSurfaces: false, automationsEnabled: true, mcpAppsDashboardEnabled: true, signedIn: true };

describe("sidebar destinations", () => {
  test("signed out with the switch on hides Dashboard and Automations", () => {
    expect(sidebarDestinations({ ...SIGNED_OUT, hideCloudDestinations: true })).toEqual({ dashboard: false, automations: false });
  });
  test("signed out with the switch off keeps both", () => {
    expect(sidebarDestinations({ ...SIGNED_OUT, hideCloudDestinations: false })).toEqual({ dashboard: true, automations: true });
  });
  test("signed in is unchanged whatever the switch says", () => {
    for (const hideCloudDestinations of [true, false]) {
      expect(sidebarDestinations({ ...SIGNED_IN, hideCloudDestinations })).toEqual({ dashboard: true, automations: true });
    }
    expect(sidebarDestinations({ ...SIGNED_IN, automationsEnabled: false, mcpAppsDashboardEnabled: false, hideCloudDestinations: true })).toEqual({ dashboard: false, automations: false });
    expect(sidebarDestinations({ ...SIGNED_IN, automationsEnabled: true, mcpAppsDashboardEnabled: false, hideCloudDestinations: true })).toEqual({ dashboard: false, automations: true });
  });
  test("web and plain OpenWork (not signed out on desktop) are unchanged", () => {
    expect(sidebarDestinations({ signedOutDesktopSurfaces: false, automationsEnabled: false, mcpAppsDashboardEnabled: false, signedIn: false, hideCloudDestinations: false })).toEqual({ dashboard: false, automations: false });
  });
});

describe("the preference", () => {
  test("a person's choice wins; unset follows the build", () => {
    setFlavor("yoraito");
    expect(localFlag(undefined)).toBe(true);
    expect(localFlag(false)).toBe(false);
    setFlavor(null);
    expect(localFlag(undefined)).toBe(false);
    expect(localFlag(true)).toBe(true);
  });
});

describe("the Advanced switch", () => {
  async function text(flavor: string | null): Promise<string> {
    setFlavor(flavor);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AdvancedCloudDestinationsSection />); await new Promise((resolve) => setTimeout(resolve, 10)); });
    const out = container.textContent ?? "";
    await act(async () => root.unmount());
    container.remove();
    return out;
  }
  test("renders nothing outside the YoraitoWork build", async () => {
    // Mounting it there needs the full local-preferences provider, so the decision itself is checked.
    setFlavor("yoraito");
    expect(showYoraitoAdvancedSections()).toBe(true);
    expect(await text(null)).toBe("");
    expect(await text("openwork")).toBe("");
  });
});
