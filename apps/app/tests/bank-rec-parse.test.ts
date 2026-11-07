import { describe, expect, test } from "bun:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { TransformStream } from "node:stream/web";

import {
  mapStatementColumns,
  parseAmount,
  parseDate,
  parseDelimited,
  parseStatement,
  parseXlsx,
  withinOneEdit,
} from "../src/finance/bank-rec/parse";
import { createBankRecScenario, scenarioToDelimited } from "../src/finance/bank-rec/scenario";
import { writeXlsxWorkbook } from "@openwork/workbook";

// Bun 1.2 lacks Web Streams compression; the workbook uses it for XLSX.
function zlibTransform(mode: "deflate" | "inflate") {
  const chunks: Uint8Array[] = [];
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk) {
      chunks.push(chunk);
    },
    flush(controller) {
      const input = Buffer.concat(chunks);
      controller.enqueue(
        new Uint8Array(mode === "deflate" ? deflateRawSync(input) : inflateRawSync(input)),
      );
    },
  });
  return { readable: stream.readable, writable: stream.writable };
}
if (!("CompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "CompressionStream", {
    value: class {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor() {
        const stream = zlibTransform("deflate");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    },
  });
}
if (!("DecompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "DecompressionStream", {
    value: class {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor() {
        const stream = zlibTransform("inflate");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    },
  });
}

describe("parseDelimited", () => {
  test("handles quoted commas and escaped quotes", () => {
    const table = parseDelimited('Date,Description,Amount\n2026-09-01,"ACME, LTD",1000\n2026-09-02,"Say ""hi""",-20');
    expect(table.headers).toEqual(["Date", "Description", "Amount"]);
    expect(table.rows[0]).toEqual(["2026-09-01", "ACME, LTD", "1000"]);
    expect(table.rows[1]?.[1]).toBe('Say "hi"');
  });

  test("detects tabs and semicolons", () => {
    expect(parseDelimited("a\tb\n1\t2").headers).toEqual(["a", "b"]);
    expect(parseDelimited("a;b\n1;2").headers).toEqual(["a", "b"]);
  });

  test("strips a BOM", () => {
    expect(parseDelimited("\uFEFFDate,Amount\n2026-09-01,10").headers[0]).toBe("Date");
  });
});

describe("parseAmount", () => {
  test("handles currency, commas, parentheses, and trailing minus", () => {
    expect(parseAmount("₹1,25,000.50")).toBe(125000.5);
    expect(parseAmount("($1,240)")).toBe(-1240);
    expect(parseAmount("1,240-")).toBe(-1240);
    expect(parseAmount("")).toBeNull();
  });
});

describe("parseDate", () => {
  test("parses ISO, DMY, MDY, and named months", () => {
    expect(parseDate("2026-09-01")).toBe("2026-09-01");
    expect(parseDate("01/09/2026", "DMY")).toBe("2026-09-01");
    expect(parseDate("09/01/2026", "MDY")).toBe("2026-09-01");
    expect(parseDate("01 Sep 2026")).toBe("2026-09-01");
  });

  test("rejects an impossible date", () => {
    expect(parseDate("31/02/2026", "DMY")).toBeNull();
  });
});

describe("parseStatement", () => {
  test("maps a debit/credit bank statement and a GL", () => {
    const scenario = createBankRecScenario("clean");
    const bank = parseStatement("bank", scenario.bank, scenario.settings);
    const ledger = parseStatement("ledger", scenario.ledger, scenario.settings);
    expect(bank.rows).toHaveLength(8);
    expect(ledger.rows).toHaveLength(8);
    expect(bank.rows[0]?.amount).toBe(125000);
    expect(bank.rows[1]?.amount).toBe(-45000);
    expect(ledger.rows[0]?.amount).toBe(125000);
  });

  test("parses an HDFC-style DMY statement with ₹ and withdrawal/deposit", () => {
    const scenario = createBankRecScenario("dmy");
    const bank = parseStatement("bank", scenario.bank, scenario.settings);
    expect(bank.rows).toHaveLength(8);
    expect(bank.rows[0]?.date).toBe("2026-09-01");
    expect(bank.rows[0]?.amount).toBe(125000);
  });

  test("warns and skips unreadable rows", () => {
    const parsed = parseStatement("bank", {
      headers: ["Date", "Description", "Amount"],
      rows: [["not-a-date", "Bad", "10"], ["2026-09-01", "Good", "20"]],
    });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.warnings[0]).toContain("unreadable date");
  });

  test("parses the same scenario from CSV and TSV", () => {
    const scenario = createBankRecScenario("clean");
    for (const delimiter of [",", "\t"]) {
      const text = scenarioToDelimited(scenario, "bank", delimiter);
      const table = parseDelimited(text, delimiter);
      const bank = parseStatement("bank", table, scenario.settings);
      expect(bank.rows).toHaveLength(8);
    }
  });

  test("parses an XLSX workbook", async () => {
    const scenario = createBankRecScenario("clean");
    const workbook = await writeXlsxWorkbook([
      { name: "Bank", rows: [scenario.bank.headers, ...scenario.bank.rows], header: true },
    ]);
    const table = await parseXlsx(workbook.bytes);
    const bank = parseStatement("bank", table, scenario.settings);
    expect(bank.rows).toHaveLength(8);
    expect(bank.rows[0]?.amount).toBe(125000);
  });
});

describe("misspelled headings", () => {
  const map = (headers: string[]) => mapStatementColumns("bank", headers);

  test("a heading one typo from a known one is still recognised, in any column", () => {
    expect(map(["Date", "Narration", "Withdrawl Amt", "Deposit Amt"]).debit).toBe(2);
    expect(map(["Date", "Description", "Debt", "Credit"]).debit).toBeNull(); // "debt" is not within reach of the short alias "debit"
    expect(map(["Date", "Narraton", "Debit", "Credit"]).description).toBe(1);
    expect(map(["Date", "Particulrs", "Debit", "Credit"]).description).toBe(1);
  });

  test("two typos, short aliases and unrelated words are not matched", () => {
    expect(map(["Date", "Details", "Withdrwl Amt", "Deposit"]).debit).toBeNull();
    expect(map(["Date", "Details", "Debit", "Crd"]).credit).toBeNull();
    expect(map(["Date", "Details", "Refer", "Amount"]).reference).toBeNull();
  });

  test("an exact heading always wins over a near one", () => {
    expect(map(["Date", "Description", "Withdrawl", "Withdrawal", "Credit"]).debit).toBe(3);
  });
});

describe("withinOneEdit", () => {
  test("one inserted, deleted or changed letter only", () => {
    expect(withinOneEdit("withdrawl", "withdrawal")).toBe(true);
    expect(withinOneEdit("narratoin", "narration")).toBe(false); // a swap is two edits, so not matched
    expect(withinOneEdit("deposit", "deposits")).toBe(true);
    expect(withinOneEdit("deposit", "deposit")).toBe(false);
    expect(withinOneEdit("abc", "xyz")).toBe(false);
  });
});
