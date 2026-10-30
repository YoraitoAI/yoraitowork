import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FinanceCopilotPreview } from "../src/finance-copilot-preview";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("FinanceCopilotPreview", () => {
  test("renders the ask-first copilot with suggestions", () => {
    const html = renderToStaticMarkup(<FinanceCopilotPreview />);
    expect(html).toContain("Ask in plain English");
    expect(html).toContain("The answer comes with the tool.");
    expect(html).toContain('data-testid="copilot-input"');
    expect(html).toContain('data-testid="suggest-working-capital"');
    expect(html).toContain('data-testid="suggest-valuation"');
  });
});
