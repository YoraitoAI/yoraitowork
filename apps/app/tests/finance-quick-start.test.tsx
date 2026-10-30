import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FINANCE_QUICK_START, FinanceQuickStart } from "../src/components/chat/finance-quick-start";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("finance quick start", () => {
  test("offers the three first-run finance questions", () => {
    const html = renderToStaticMarkup(<FinanceQuickStart onPrompt={() => undefined} />);
    expect(html).toContain('data-testid="finance-quick-start"');
    expect(html).toContain("Reconcile a bank statement");
    expect(html).toContain("Working capital");
    expect(html).toContain("Earnings quality");
    expect(FINANCE_QUICK_START).toHaveLength(3);
  });
});
