import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let GeneralSettingsView: typeof import("../src/react-app/domains/settings/pages/general-view")["GeneralSettingsView"];
beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://web.example/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  GeneralSettingsView = (await import("../src/react-app/domains/settings/pages/general-view")).GeneralSettingsView;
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

async function textOf(flavor: string | null): Promise<string> {
  setFlavor(flavor);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<GeneralSettingsView onNavigateTab={() => undefined} developerMode={false} onSendFeedback={() => undefined} onJoinDiscord={() => undefined} onReportIssue={() => undefined} />);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  const text = container.textContent ?? "";
  await act(async () => root.unmount());
  container.remove();
  return text;
}

describe("local-only build hides OpenWork feedback channels", () => {
  test("the YoraitoWork build shows no feedback, Discord or issue links", async () => {
    const text = await textOf("yoraito");
    expect(text).not.toContain("Send feedback");
    expect(text).not.toContain("Join Discord");
    expect(text).not.toContain("Report an issue");
    expect(text).not.toContain("Help shape OpenWork");
    // The rest of the page is still there.
    expect(text).toContain("Preferences");
  });

  test("other builds keep them", async () => {
    const text = await textOf(null);
    expect(text).toContain("Send feedback");
    expect(text).toContain("Join Discord");
    expect(text).toContain("Report an issue");
  });
});
