import { afterEach, describe, expect, test } from "bun:test";

import { faviconUrlForHref } from "../src/lib/favicon";
import { parseWebSearchResults } from "../src/lib/websearch-results";

const block = (title: string, url: string, highlights = "") => `Title: ${title}\nURL: ${url}${highlights ? `\nHighlights: ${highlights}` : ""}`;

describe("parseWebSearchResults", () => {
  test("reads title, url and highlights from each result block", () => {
    const output = [block("IRS mileage rates", "https://www.irs.gov/tax-professionals/standard-mileage-rates", "The rate is set each year."), block("Second", "https://example.com/two")].join("\n---\n");
    expect(parseWebSearchResults(output)).toEqual([
      { title: "IRS mileage rates", url: "https://www.irs.gov/tax-professionals/standard-mileage-rates", description: "The rate is set each year." },
      { title: "Second", url: "https://example.com/two", description: undefined },
    ]);
  });

  test("a missing or N/A title falls back to the host name", () => {
    expect(parseWebSearchResults("URL: https://docs.example.com/a")[0]?.title).toBe("docs.example.com");
    expect(parseWebSearchResults(block("N/A", "https://docs.example.com/a"))[0]?.title).toBe("docs.example.com");
  });

  test("only http(s) links become results; script and file links are dropped", () => {
    const hostile = [
      block("Click me", "javascript:alert(1)"),
      block("Local file", "file:///C:/Windows/System32/config"),
      block("Data", "data:text/html,<script>alert(1)</script>"),
      block("Fine", "https://example.com/ok"),
    ].join("\n---\n");
    expect(parseWebSearchResults(hostile).map((result) => result.url)).toEqual(["https://example.com/ok"]);
  });

  test("blocks without a usable URL are skipped, not turned into broken links", () => {
    expect(parseWebSearchResults("Title: no link here")).toEqual([]);
    expect(parseWebSearchResults("Title: x\nURL: https://")).toEqual([]);
    expect(parseWebSearchResults("")).toEqual([]);
    expect(parseWebSearchResults("---\n---\n---")).toEqual([]);
  });

  test("markup in titles and highlights is returned as plain text for the UI to escape", () => {
    const [result] = parseWebSearchResults(block("<img src=x onerror=alert(1)>", "https://example.com/p", "<script>steal()</script>"));
    expect(result?.title).toBe("<img src=x onerror=alert(1)>");
    expect(result?.description).toBe("<script>steal()</script>");
  });

  test("a huge result list parses quickly", () => {
    const output = Array.from({ length: 5000 }, (_, index) => block(`Result ${index}`, `https://example.com/${index}`, "x".repeat(200))).join("\n---\n");
    const started = Date.now();
    expect(parseWebSearchResults(output)).toHaveLength(5000);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("a pathological line does not hang the parser", () => {
    const started = Date.now();
    parseWebSearchResults(`Title: ${"a".repeat(200_000)}\nURL: https://example.com/${"b".repeat(200_000)}`);
    parseWebSearchResults(`Highlights: ${"\n".repeat(100_000)}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("favicons in a local-only build", () => {
  const original = (globalThis as { window?: unknown }).window;
  afterEach(() => { if (original === undefined) delete (globalThis as { window?: unknown }).window; else (globalThis as { window?: unknown }).window = original; });
  const as = (flavor: string) => { (globalThis as { window?: unknown }).window = { __OPENWORK_ELECTRON__: { meta: { distribution: { flavor } } } }; };

  test("the regular build still builds a favicon URL, from the host only", () => {
    as("public");
    expect(faviconUrlForHref("https://www.example.com/private/path?balance=123")).toBe("https://www.google.com/s2/favicons?domain=www.example.com&sz=32");
  });

  test("the Yoraito build never requests a favicon, so no URL reaches a third party", () => {
    as("yoraito");
    expect(faviconUrlForHref("https://www.example.com/page")).toBeNull();
  });

  test("localhost and non-web links never get one in either build", () => {
    as("public");
    expect(faviconUrlForHref("http://localhost:3000/x")).toBeNull();
    expect(faviconUrlForHref("mailto:a@example.com")).toBeNull();
  });
});
