import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { BrandPreview } from "../src/brand-preview";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("BrandPreview", () => {
  test("renders the Yoraito brand and the finance promise", () => {
    const html = renderToStaticMarkup(<BrandPreview />);
    expect(html).toContain("Yoraito");
    expect(html).toContain("Every number has a receipt.");
    expect(html).toContain("Bank reconciliation");
  });

  test("renders accounting statuses and evidence", () => {
    const html = renderToStaticMarkup(<BrandPreview />);
    expect(html).toContain('data-status="blocked"');
    expect(html).toContain('data-status="completed"');
    expect(html).toContain("artefacts");
    expect(html).toContain("approved by J. Adeyemi");
  });

  test("right-aligns every amount through the amount class", () => {
    const html = renderToStaticMarkup(<BrandPreview />);
    expect(html).toContain("1,240,500.00");
    expect(html).toContain("(184,900.00)");
    expect(html).toContain("amount");
  });
});
