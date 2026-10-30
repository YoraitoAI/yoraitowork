import "../test-support/web-compression-polyfill";

import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { runBankReconciliation } from "../src/finance/bank-rec/matcher";
import { parseDelimited, parseStatement, parseXlsx } from "../src/finance/bank-rec/parse";
import { DEFAULT_BANK_REC_SETTINGS } from "../src/finance/bank-rec/types";

const dir = join(import.meta.dir, "..", "test-fixtures", "bank-rec");
const settings = (dateFormat: "auto" | "DMY" | "MDY") => ({
  ...DEFAULT_BANK_REC_SETTINGS,
  dateFormat,
});

type Expected = {
  counts: {
    bank: number;
    ledger: number;
    matched: number;
    exceptions: Record<string, number>;
  };
};

async function expected(): Promise<Expected> {
  return JSON.parse(await readFile(join(dir, "expected.json"), "utf8")) as Expected;
}

async function runCase(
  bankFile: string,
  format: "csv" | "tsv" | "xlsx",
  dateFormat: "auto" | "DMY" | "MDY",
) {
  const glText = await readFile(join(dir, "gl-qbo-sep-2026.csv"), "utf8");
  const gl = parseStatement("ledger", parseDelimited(glText), settings("auto"));

  let bank;
  if (format === "xlsx") {
    bank = parseStatement("bank", await parseXlsx(new Uint8Array(await readFile(join(dir, bankFile)))), settings(dateFormat));
  } else {
    const text = await readFile(join(dir, bankFile), "utf8");
    bank = parseStatement("bank", parseDelimited(text, format === "tsv" ? "\t" : ","), settings(dateFormat));
  }

  return runBankReconciliation(bank.rows, gl.rows, settings(dateFormat), {
    createdAt: "2026-09-30T00:00:00.000Z",
  });
}

describe("real-format bank-rec fixtures", () => {
  test("HDFC CSV: DMY dates, ₹ amounts, withdrawal/deposit columns", async () => {
    const fixture = await expected();
    const run = await runCase("bank-hdfc-sep-2026.csv", "csv", "DMY");
    expect(run.stats.bankCount).toBe(fixture.counts.bank);
    expect(run.stats.ledgerCount).toBe(fixture.counts.ledger);
    expect(run.stats.matched).toBe(fixture.counts.matched);
    expect(run.stats.exceptionCount).toBe(
      Object.values(fixture.counts.exceptions).reduce((sum, value) => sum + value, 0),
    );
  });

  test("Chase CSV: MDY dates, debit/credit columns", async () => {
    const fixture = await expected();
    const run = await runCase("bank-chase-sep-2026.csv", "csv", "MDY");
    expect(run.stats.matched).toBe(fixture.counts.matched);
  });

  test("signed amount CSV", async () => {
    const fixture = await expected();
    const run = await runCase("bank-amount-sep-2026.csv", "csv", "auto");
    expect(run.stats.matched).toBe(fixture.counts.matched);
  });

  test("TSV export", async () => {
    const fixture = await expected();
    const run = await runCase("bank-chase-sep-2026.tsv", "tsv", "MDY");
    expect(run.stats.matched).toBe(fixture.counts.matched);
  });

  test("XLSX workbook", async () => {
    const fixture = await expected();
    const run = await runCase("bank-chase-sep-2026.xlsx", "xlsx", "MDY");
    expect(run.stats.matched).toBe(fixture.counts.matched);
  });
});
