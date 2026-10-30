import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CalcReceiptPreview } from "../src/calc-receipt-preview";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("CalcReceiptPreview", () => {
  test("renders the trial balance and the total buttons", () => {
    const html = renderToStaticMarkup(<CalcReceiptPreview />);
    expect(html).toContain("Every total can show its cells.");
    expect(html).toContain("Cash at bank");
    expect(html).toContain('data-testid="cell-D9"');
    expect(html).toContain('data-testid="cell-E9"');
  });

  test("starts with a pending receipt rather than a fabricated one", () => {
    const html = renderToStaticMarkup(<CalcReceiptPreview />);
    expect(html).toContain("Building receipt");
  });

  test("offers a local model panel with no cloud fallback", () => {
    const html = renderToStaticMarkup(<CalcReceiptPreview />);
    expect(html).toContain("Local only");
    expect(html).toContain("Not tested yet.");
    expect(html).toContain('data-testid="test-local-model"');
  });
});
