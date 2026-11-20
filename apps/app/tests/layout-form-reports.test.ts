import { describe, expect, test } from "bun:test";

import { layoutSpecSchema, readLayoutForm } from "../src/finance/operations/layout-form";
import type { PdfLine, PdfPageLines } from "../src/finance/operations/pdf-words";

// What the layout reader must say when it cannot read something, instead of leaving it out. The pages are built
// directly as positioned lines (no PDF), for a made-up form.

const line = (y: number, ...cells: Array<[number, string]>): PdfLine => ({
  y,
  words: cells.map(([x, text]) => ({ text, x0: x, x1: x + text.length * 4, y, size: 8 })),
});
const page = (number: number, lines: PdfLine[], extra: Partial<PdfPageLines> = {}): PdfPageLines => ({ page: number, width: 612, height: 792, lines, ...extra });
const detailPage = (number: number, amount: string) => page(number, [
  line(760, [60, "STATEMENT"]),
  line(700, [60, "DETAIL"]),
  line(680, [60, "1.ITEM"], [200, "2.AMOUNT"]),
  line(670, [60, "Widget"], [200, amount]),
]);

const spec = (extra: Record<string, unknown> = {}) => layoutSpecSchema.parse({
  name: "Test statement",
  identify: { lines: ["^STATEMENT$"], message: "Not a statement." },
  pages: [{
    title: "^DETAIL$",
    readers: [{ kind: "grid", heading: "^1\\.ITEM\\b", columns: { ITEM: "item", AMOUNT: { field: "amount", type: "number" } } }],
  }],
  ...extra,
});

describe("layout reader: what it could not read is reported", () => {
  test("a number that is not one is named, with its page and field", () => {
    const { data, warnings } = readLayoutForm([detailPage(1, "12x")], spec());
    expect(data.amount).toBeUndefined();
    expect(warnings).toEqual(['Page 1: amount reads "12x", which is not a number, so amount was not read.']);
  });

  test("Indian digit grouping and bracketed negatives are numbers", () => {
    expect(readLayoutForm([detailPage(1, "1,02,500.00")], spec()).data.amount).toBe(102500);
    const bracketed = readLayoutForm([detailPage(1, "(250.00)")], spec());
    expect(bracketed.data.amount).toBe(-250);
    expect(bracketed.warnings).toEqual([]);
  });

  test("a page that matches none of the layout's pages is reported, unless the layout says it is left out", () => {
    const stray = page(2, [line(760, [60, "TERMS AND CONDITIONS"]), line(740, [60, "Payment within 30 days"])]);
    const blank = page(3, []);
    const noted = readLayoutForm([detailPage(1, "10"), stray, blank], spec());
    expect(noted.warnings).toEqual([
      "Page 3 has no text layer and was not read.",
      "Page 2 matched none of the layout's pages and was not read.",
    ].sort((a, b) => noted.warnings.indexOf(a) - noted.warnings.indexOf(b)));
    expect(noted.warnings).toContain("Page 2 matched none of the layout's pages and was not read.");
    expect(noted.warnings.some((message) => message.startsWith("Page 3 matched"))).toBe(false);

    const ignored = readLayoutForm([detailPage(1, "10"), stray], spec({ ignorePages: ["^TERMS AND CONDITIONS$"] }));
    expect(ignored.warnings).toEqual([]);
  });

  test("a check whose value could not be read says it was not run; a check with its own when stays quiet", () => {
    const missing = readLayoutForm([detailPage(1, "10")], spec({ checks: [{ near: ["amount", "declared"], tolerance: 0, message: "Amount {a} against {b}." }] }));
    expect(missing.warnings).toEqual(["A check was not run because declared could not be read."]);

    const optional = readLayoutForm([detailPage(1, "10")], spec({ checks: [{ near: ["amount", "declared"], when: ["declared"], tolerance: 0, message: "Amount {a} against {b}." }] }));
    expect(optional.warnings).toEqual([]);

    const mismatch = readLayoutForm([detailPage(1, "10")], spec({ defaults: { declared: 12 }, checks: [{ near: ["amount", "declared"], tolerance: 0, message: "Amount {a} against {b}." }] }));
    expect(mismatch.warnings).toEqual(["Amount 10 against 12."]);
  });

  test("a page that is mostly turned text is reported; a small turned watermark is not", () => {
    const sideways = page(1, [line(700, [60, "x"])], { turnedChars: 900 });
    expect(readLayoutForm([detailPage(2, "10"), sideways], spec({ ignorePages: ["^x$"] })).warnings).toEqual([
      "Page 1: most of its text (900 characters) is drawn turned and is skipped as watermark text, so the page may be sideways. Turn it upright and read it again.",
    ]);
    const watermarked = { ...detailPage(1, "10"), turnedChars: 13 };
    expect(readLayoutForm([watermarked], spec()).warnings).toEqual([]);
  });
});
