import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * The finance engine must pick up work from the shape of the data, not from a customer, bank, vendor
 * or one country's forms. This test keeps it that way: a name from a single case may not appear in
 * `src/finance` unless the file is listed below with the reason it is still there.
 *
 * The list is a ratchet. A listed file that no longer contains such a term fails the test, so the
 * entry has to be removed; the list can only shrink.
 */
const CASE_TERMS = /icegate|hdfc|icici|\bsbi\b|\bigst\b|\bgstin\b|\bhsn\b|bill[ _]of[ _]entry|bill_of_entry|billofentry/i;

const KNOWN: Record<string, string> = {
  "operations/bill-of-entry.ts": "deprecated; to be removed once frozen flows are migrated to document.read_layout + costing.allocate",
  "operations/landed-cost.ts": "deprecated; to be removed with bill-of-entry",
  "operations/index.ts": "exports the deprecated bill-of-entry tool",
  "tools/index.ts": "registers the deprecated bill-of-entry tool",
  "tools/operation-run-tools.ts": "run-permission list still names the deprecated tool",
  "ocr/index.ts": "default classifier pattern for a customs form; to become a setting",
};

const root = join(import.meta.dir, "..", "src", "finance");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

describe("no case-specific names in the finance engine", () => {
  const hits = new Map<string, string[]>();
  for (const file of sourceFiles(root)) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    const found = lines.flatMap((line, index) => (CASE_TERMS.test(line) ? [`${index + 1}: ${line.trim().slice(0, 100)}`] : []));
    if (found.length) hits.set(relative(root, file).split(sep).join("/"), found);
  }

  test("only the listed files name a single case", () => {
    const unlisted = [...hits].filter(([file]) => !(file in KNOWN));
    expect(unlisted.map(([file, lines]) => `${file}\n  ${lines.join("\n  ")}`)).toEqual([]);
  });

  test("every listed file still needs its entry", () => {
    expect(Object.keys(KNOWN).filter((file) => !hits.has(file))).toEqual([]);
  });
});
