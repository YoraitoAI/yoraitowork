import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { querySqliteTool } from "../src/finance/operations/sql";

describe("query.sqlite", () => {
  test("reads a local SQLite file with a database hash and no writes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-sqlite-"));
    const path = join(dir, "books.db");
    try {
      const { Database } = await import("bun:sqlite") as { Database: new (path: string) => { exec(sql: string): void; close(): void } };
      const db = new Database(path); db.exec("create table t (id integer, name text); insert into t values (1, 'Acme')"); db.close();
      const result = await querySqliteTool.run({ path, sql: "select * from t" }) as { databaseHash: string; rows: Array<{ name: string }> };
      expect(result.databaseHash).toHaveLength(64);
      expect(result.rows[0]?.name).toBe("Acme");
      await expect(querySqliteTool.run({ path, sql: "delete from t" })).rejects.toThrow("read-only");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
