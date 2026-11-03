import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listZipEntries, readZipTextEntry, zipEntryMap } from "@openwork/workbook";
import { reportPackTool } from "../src/finance/operations/report";

describe("report.pack", () => {
  test("writes source artifacts and cell evidence into a ZIP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-report-"));
    try {
      const source = join(dir, "workbook.xlsx");
      await Bun.write(source, "fake workbook bytes");
      const path = join(dir, "report.zip");
      const result = await reportPackTool.run({
        path, title: "September close", summary: "Close pack",
        items: [{ name: "workbook.xlsx", path: source, mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }],
        cells: [{ sheet: "Summary", cell: "B2", value: 125, source: "steps.total", valueHash: "a".repeat(64) }],
        evidence: { runId: "run_1" },
        lineage: [{ stepId: "query", snapshotId: "sep", queryHash: "b".repeat(64), rowLineage: { granularity: "row" } }],
      }) as { entries: string[]; sha256: string };
      expect(result.sha256).toHaveLength(64);
      expect(result.entries).toContain("items/workbook.xlsx");
      expect(existsSync(path)).toBe(true);
      const entries = await listZipEntries(readFileSync(path));
      expect(entries.map((entry) => entry.name)).toContain("report.json");
      expect(entries.map((entry) => entry.name)).toContain("items/workbook.xlsx");
      expect(entries.map((entry) => entry.name)).toContain("lineage.json");
      const bytes = new Uint8Array(readFileSync(path));
      const report = JSON.parse(await readZipTextEntry(bytes, zipEntryMap(entries), "report.json") ?? "{}") as { lineage: Array<{ snapshotId: string }> };
      expect(report.lineage[0]?.snapshotId).toBe("sep");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("writes a PDF report with cell evidence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-report-pdf-"));
    try {
      const path = join(dir, "report.pdf");
      const result = await reportPackTool.run({ path, title: "Close pack", cells: [{ sheet: "S", cell: "A1", source: "step", value: 1 }] }) as { bytes: number };
      expect(result.bytes).toBeGreaterThan(100);
      expect(readFileSync(path).subarray(0, 4).toString()).toBe("%PDF");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
