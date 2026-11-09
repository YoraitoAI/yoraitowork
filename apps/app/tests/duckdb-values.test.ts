import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";

type Query = { rows: Array<Record<string, unknown>> };

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-values-"));
  process.env.YORAITO_DATA_DIR = join(dir, "data");
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function query(dir: string, sql: string): Promise<Query> {
  const source = join(dir, "t.csv");
  writeFileSync(source, ["Date,Amount", "2026-06-01,300.50", "2026-10-31,19.99"].join(String.fromCharCode(10)) + String.fromCharCode(10));
  const loaded = await dataIngestTool.run({ sources: [{ path: source, headerRow: 1, table: "t" }] }) as { snapshotId: string };
  return await queryDuckdbTool.run({ snapshotId: loaded.snapshotId, sql }) as Query;
}

describe("query.duckdb returns plain values", () => {
  test("a date is its calendar date, not a day count", async () => {
    await inTempDir(async (dir) => {
      const result = await query(dir, "select Date from t order by Date");
      expect(result.rows.map((row) => row.Date)).toEqual(["2026-06-01", "2026-10-31"]);
    });
  });

  test("a decimal is a number, so a result can go straight into a calculation or a workbook", async () => {
    await inTempDir(async (dir) => {
      const result = await query(dir, "select cast(Amount as decimal(10,2)) as amount from t order by Date");
      expect(result.rows.map((row) => row.amount)).toEqual([300.5, 19.99]);
    });
  });

  test("a decimal too long for a number keeps all its digits as text", async () => {
    await inTempDir(async (dir) => {
      const result = await query(dir, "select cast('123456789012345678.12' as decimal(38,2)) as big from t limit 1");
      expect(result.rows[0]?.big).toBe("123456789012345678.12");
    });
  });

  test("timestamps and times read as text; ordinary numbers, text and nulls are untouched", async () => {
    await inTempDir(async (dir) => {
      const result = await query(dir, "select cast(Date as timestamp) as ts, cast('10:30:15' as time) as tm, 42 as n, 'abc' as s, null as nothing from t limit 1");
      expect(result.rows[0]).toEqual({ ts: "2026-06-01 00:00:00", tm: "10:30:15", n: 42, s: "abc", nothing: null });
    });
  });

  test("a sum over decimals is a number the calculation can use", async () => {
    await inTempDir(async (dir) => {
      const result = await query(dir, "select sum(cast(Amount as decimal(10,2))) as total from t");
      expect(result.rows[0]?.total).toBe(320.49);
    });
  });
});
