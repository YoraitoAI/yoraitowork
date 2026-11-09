import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";
import { tableReadTool } from "../src/finance/operations/table";
import { decodeText } from "../src/finance/operations/text-encoding";

const NL = String.fromCharCode(10);
type Loaded = { snapshotId: string; parquet: Array<{ encoding?: string; rows: number }> };
type Query = { rows: Array<Record<string, unknown>> };

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-encoding-"));
  process.env.YORAITO_DATA_DIR = join(dir, "data");
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// What Excel's "CSV" writes: Windows-1252, where an accented letter is ONE byte that is not valid UTF-8.
const cp1252 = (text: string) => Buffer.from(text, "latin1");
const lines = ["Fecha,Descripcion,Importe", "2026-10-01,Zoë Delta Tools,10.50", "2026-10-02,Niño Atlas Freight,20.25"].join(NL) + NL;

async function descriptions(snapshotId: string): Promise<unknown[]> {
  const result = await queryDuckdbTool.run({ snapshotId, sql: "select Descripcion from t order by Fecha" }) as Query;
  return result.rows.map((row) => row.Descripcion);
}

describe("a file that is not UTF-8 is refused with a way forward, never guessed at", () => {
  test("loading it says what to do, in words, not a database error", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(lines));
      const error = await dataIngestTool.run({ sources: [{ path, table: "t" }] }).then(() => null, (reason: unknown) => reason);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("not UTF-8 text");
      expect((error as Error).message).toContain("windows-1252");
      expect((error as Error).message).not.toContain("Invalid Input Error");
    });
  });

  test("table.read does not hand back replacement characters; it refuses", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(lines));
      await expect(tableReadTool.run({ path })).rejects.toThrow("not UTF-8 text");
    });
  });
});

describe("encoding names the file's encoding and the text comes through exactly", () => {
  test("windows-1252 through data.ingest", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(lines));
      const loaded = await dataIngestTool.run({ sources: [{ path, table: "t", encoding: "windows-1252" }] }) as Loaded;
      expect(loaded.parquet[0]).toMatchObject({ rows: 2, encoding: "windows-1252" });
      expect(await descriptions(loaded.snapshotId)).toEqual(["Zoë Delta Tools", "Niño Atlas Freight"]);
    });
  });

  test("the raw file in the snapshot is exactly what was received", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      const original = cp1252(lines);
      writeFileSync(path, original);
      await dataIngestTool.run({ sources: [{ path, table: "t", encoding: "windows-1252" }] });
      const root = join(process.env.YORAITO_DATA_DIR ?? "", "snapshots");
      const snapshot = readdirSync(root)[0] ?? "";
      const raw = readFileSync(join(root, snapshot, "raw", "01-x.csv"));
      expect(createHash("sha256").update(raw).digest("hex")).toBe(createHash("sha256").update(original).digest("hex"));
    });
  });

  test("with a heading row named, past a preamble", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(["Extracto de Cuenta", "Cliente: José Ñandú", lines].join(NL)));
      const loaded = await dataIngestTool.run({ sources: [{ path, table: "t", headerRow: 3, encoding: "windows-1252" }] }) as Loaded;
      expect(await descriptions(loaded.snapshotId)).toEqual(["Zoë Delta Tools", "Niño Atlas Freight"]);
    });
  });

  test("UTF-16 with a byte-order mark", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, Buffer.from("﻿" + lines, "utf16le"));
      const loaded = await dataIngestTool.run({ sources: [{ path, table: "t", encoding: "utf-16le" }] }) as Loaded;
      expect(await descriptions(loaded.snapshotId)).toEqual(["Zoë Delta Tools", "Niño Atlas Freight"]);
    });
  });

  test("table.read with the encoding", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(lines));
      const table = await tableReadTool.run({ path, encoding: "windows-1252" }) as { rows: Array<Record<string, unknown>> };
      expect(table.rows.map((row) => row.Descripcion)).toEqual(["Zoë Delta Tools", "Niño Atlas Freight"]);
    });
  });

  test("an unknown encoding is a clear error", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, cp1252(lines));
      await expect(tableReadTool.run({ path, encoding: "klingon-9" })).rejects.toThrow('Unknown text encoding "klingon-9"');
    });
  });
});

describe("a file's empty last line is not a row", () => {
  test("table.read agrees with data.ingest on the row count", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, Buffer.from(lines, "utf8")); // ends with a newline
      const table = await tableReadTool.run({ path }) as { rows: unknown[] };
      const loaded = await dataIngestTool.run({ sources: [{ path, table: "t" }] }) as Loaded;
      expect(table.rows).toHaveLength(2);
      expect(loaded.parquet[0]?.rows).toBe(2);
    });
  });
});

describe("UTF-8 is unchanged", () => {
  test("a UTF-8 file, with a byte-order mark, loads with no encoding named and reports none", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "x.csv");
      writeFileSync(path, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines, "utf8")]));
      const loaded = await dataIngestTool.run({ sources: [{ path, table: "t" }] }) as Loaded;
      expect(loaded.parquet[0]?.encoding).toBeUndefined();
      expect(await descriptions(loaded.snapshotId)).toEqual(["Zoë Delta Tools", "Niño Atlas Freight"]);
    });
  });

  test("naming utf-8 is the same as naming nothing", () => {
    expect(decodeText(Buffer.from("café", "utf8"), "UTF-8", "f")).toBe("café");
    expect(decodeText(Buffer.from("café", "utf8"), undefined, "f")).toBe("café");
  });
});
