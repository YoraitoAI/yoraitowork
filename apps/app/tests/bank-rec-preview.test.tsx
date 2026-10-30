import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { BankRecPreview } from "../src/bank-rec-preview";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("BankRecPreview", () => {
  test("renders the user-driven controls", () => {
    const html = renderToStaticMarkup(<BankRecPreview />);
    expect(html).toContain("Drive the match.");
    expect(html).toContain('data-testid="bank-file"');
    expect(html).toContain('data-testid="ledger-file"');
    expect(html).toContain('data-testid="run-bank-rec"');
    expect(html).toContain('data-testid="scenario-timing"');
  });

  test("does not show a fabricated run before the user runs it", () => {
    const html = renderToStaticMarkup(<BankRecPreview />);
    expect(html).not.toContain('data-testid="stat-matched"');
  });
});
