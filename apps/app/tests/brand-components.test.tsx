import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import {
  BrandMark,
  EvidenceChip,
  Money,
  ProvenanceLine,
  StatusPill,
  formatMoney,
} from "../src/brand";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

describe("formatMoney", () => {
  test("formats with two decimals and thousands separators", () => {
    expect(formatMoney(1240)).toBe("1,240.00");
    expect(formatMoney(1234567.8)).toBe("1,234,567.80");
  });

  test("uses accounting parentheses for negatives", () => {
    expect(formatMoney(-1240)).toBe("(1,240.00)");
  });

  test("uses an em dash for zero by default", () => {
    expect(formatMoney(0)).toBe("—");
    expect(formatMoney(0, { zero: "zero" })).toBe("0.00");
  });

  test("can prefix a currency symbol", () => {
    expect(formatMoney(-1240, { currency: "$", showCurrency: true })).toBe("($1,240.00)");
  });
});

describe("Money", () => {
  test("uses the tabular amount class and marks negatives", () => {
    const html = renderToStaticMarkup(<Money value={-1240} currency="$" showCurrency />);
    expect(html).toContain("amount");
    expect(html).toContain("amount-negative");
    expect(html).toContain("($1,240.00)");
    expect(html).toContain('data-negative="true"');
  });

  test("does not mark a positive amount negative", () => {
    const html = renderToStaticMarkup(<Money value={1240} />);
    expect(html).not.toContain("amount-negative");
    expect(html).toContain("1,240.00");
  });
});

describe("brand components", () => {
  test("brand mark renders the product name", () => {
    const html = renderToStaticMarkup(<BrandMark />);
    expect(html).toContain("Yoraito");
    expect(html).toContain("yp-brand-mark");
  });

  test("brand mark can carry an organisation wordmark", () => {
    const html = renderToStaticMarkup(<BrandMark wordmark="Acme Finance" />);
    expect(html).toContain("Acme Finance");
    expect(html).not.toContain(">Yoraito<");
  });

  test("status pill carries icon, text, and status data", () => {
    const html = renderToStaticMarkup(<StatusPill status="completed" />);
    expect(html).toContain('data-status="completed"');
    expect(html).toContain("Completed");
    expect(html).toContain("<svg");
  });

  test("status pill distinguishes changes requested from blocked", () => {
    const changes = renderToStaticMarkup(<StatusPill status="changes_requested" />);
    const blocked = renderToStaticMarkup(<StatusPill status="blocked" />);
    expect(changes).toContain("Changes requested");
    expect(blocked).toContain("Blocked");
    expect(changes).not.toBe(blocked);
  });

  test("evidence chip pluralises artefacts and exceptions", () => {
    const one = renderToStaticMarkup(<EvidenceChip artefacts={1} exceptions={1} />);
    const many = renderToStaticMarkup(<EvidenceChip artefacts={3} exceptions={0} />);
    expect(one).toContain("1 artefact");
    expect(one).toContain("1 exception");
    expect(many).toContain("3 artefacts");
    expect(many).toContain("0 exceptions");
  });

  test("provenance line names actor, date, and source", () => {
    const html = renderToStaticMarkup(
      <ProvenanceLine actor="J. Adeyemi" at="14 Oct 26" source="Xero TB v4" />,
    );
    expect(html).toContain("approved by J. Adeyemi");
    expect(html).toContain("14 Oct 26");
    expect(html).toContain("src: Xero TB v4");
  });
});
