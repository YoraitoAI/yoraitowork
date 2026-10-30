import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { PilotPreview } from "../src/pilot-preview";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("PilotPreview", () => {
  test("renders read-only pilot tasks and the watch-me surface", () => {
    const html = renderToStaticMarkup(<PilotPreview />);
    expect(html).toContain("Read-only pilot");
    expect(html).toContain("Walk through five tasks.");
    expect(html).toContain('data-testid="task-brand"');
    expect(html).toContain('data-testid="start-recording"');
    expect(html).toContain('data-testid="export-pilot-report"');
  });

  test("starts with zero completed tasks", () => {
    const html = renderToStaticMarkup(<PilotPreview />);
    expect(html).toContain("0/5 done");
  });
});
