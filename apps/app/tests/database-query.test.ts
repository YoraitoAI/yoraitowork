import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { databaseOperations } from "../src/finance/operations/database";

const saved = Object.fromEntries(["YORAITO_POSTGRES_URL", "YORAITO_MYSQL_URL", "YORAITO_PSQL_BIN", "YORAITO_MYSQL_BIN"].map((key) => [key, process.env[key]]));
afterEach(() => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });

function fakeClient(dir: string, name: string) {
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\nprintf 'id\\tname\\n1\\tAcme\\n'\n");
  chmodSync(path, 0o755);
  return path;
}

describe("external database queries", () => {
  test("Postgres reads tabular rows through a read-only CLI invocation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-db-"));
    try {
      process.env.YORAITO_PSQL_BIN = fakeClient(dir, "psql");
      process.env.YORAITO_POSTGRES_URL = "postgres://user:pass@localhost/db";
      const result = await databaseOperations[0]!.run({ sql: "select * from vendors" }) as { rows: Array<{ name: string }> };
      expect(result.rows[0]?.name).toBe("Acme");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("MySQL reads tabular rows through a read-only CLI invocation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-db-"));
    try {
      process.env.YORAITO_MYSQL_BIN = fakeClient(dir, "mysql");
      process.env.YORAITO_MYSQL_URL = "mysql://user:pass@localhost:3306/db";
      const result = await databaseOperations[1]!.run({ sql: "select * from vendors" }) as { rows: Array<{ name: string }> };
      expect(result.rows[0]?.name).toBe("Acme");
      await expect(databaseOperations[1]!.run({ sql: "delete from vendors" })).rejects.toThrow("read-only");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
