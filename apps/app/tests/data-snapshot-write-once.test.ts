import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateFlowDefinition, validateNewFlow } from "../src/finance/flows/runner";
import { dataContractTool } from "../src/finance/operations/data-contract";
import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";

const NL = String.fromCharCode(10);
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

async function inTempDir<T>(run: (dir: string, data: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-write-once-"));
  const data = join(dir, "data");
  process.env.YORAITO_DATA_DIR = data;
  try { return await run(dir, data); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const csv = (dir: string, name: string, lines: string[]) => {
  const path = join(dir, name);
  writeFileSync(path, lines.join(NL) + NL);
  return path;
};

type Header = { row: number; skippedRows: number; skippedSha256?: string };

describe("a snapshot is written once", () => {
  test("the same id cannot be used twice, and the first snapshot is left exactly as it was", async () => {
    await inTempDir(async (dir, data) => {
      const first = csv(dir, "a.csv", ["x,y", "1,2"]);
      const second = csv(dir, "b.csv", ["x,y", "9,9"]);
      await dataSnapshotTool.run({ snapshotId: "march", sourceFiles: [{ path: first }] });
      const before = readFileSync(join(data, "snapshots", "march", "manifest.json"), "utf8");
      await expect(dataSnapshotTool.run({ snapshotId: "march", sourceFiles: [{ path: second }] })).rejects.toThrow("already exists");
      expect(readFileSync(join(data, "snapshots", "march", "manifest.json"), "utf8")).toBe(before);
      expect(readdirSync(join(data, "snapshots", "march", "raw"))).toEqual(["01-a.csv"]);
    });
  });

  test("default ids made back to back never collide", async () => {
    await inTempDir(async (dir) => {
      const source = csv(dir, "a.csv", ["x", "1"]);
      const ids = await Promise.all(Array.from({ length: 8 }, () => dataSnapshotTool.run({ sourceFiles: [{ path: source }] }).then((result) => (result as { snapshotId: string }).snapshotId)));
      expect(new Set(ids).size).toBe(8);
    });
  });

  test("a failed snapshot leaves nothing behind and does not block its id", async () => {
    await inTempDir(async (dir, data) => {
      await expect(dataSnapshotTool.run({ snapshotId: "retry", sourceFiles: [{ path: join(dir, "missing.csv") }] })).rejects.toThrow();
      expect(existsSync(join(data, "snapshots", "retry"))).toBe(false);
      const real = csv(dir, "a.csv", ["x", "1"]);
      await dataSnapshotTool.run({ snapshotId: "retry", sourceFiles: [{ path: real }] });
      expect(existsSync(join(data, "snapshots", "retry", "manifest.json"))).toBe(true);
    });
  });

  test("a table cannot be replaced either, and its hash stays true", async () => {
    await inTempDir(async (dir) => {
      const source = csv(dir, "a.csv", ["x,y", "1,2", "3,4"]);
      await dataSnapshotTool.run({ snapshotId: "s", sourceFiles: [{ path: source }] });
      const first = await dataParquetTool.run({ snapshotId: "s", file: "01-a.csv", table: "t" }) as { parquetHash: string; parquetPath: string };
      await expect(dataParquetTool.run({ snapshotId: "s", file: "01-a.csv", table: "t" })).rejects.toThrow("already exists");
      expect(sha(readFileSync(first.parquetPath))).toBe(first.parquetHash);
    });
  });
});

describe("the manifest records where each file came from", () => {
  test("the hash is the original file's, with its path, import time and source system", async () => {
    await inTempDir(async (dir, data) => {
      const source = csv(dir, "export.csv", ["x,y", "1,2"]);
      await dataSnapshotTool.run({ snapshotId: "prov", sourceFiles: [{ path: source, system: "bank-portal" }, { path: csv(dir, "b.csv", ["z", "1"]) }] });
      const manifest = JSON.parse(readFileSync(join(data, "snapshots", "prov", "manifest.json"), "utf8")) as { createdAt: string; files: Array<{ sourceHash: string; originalPath: string; importedAt: string; sourceSystem: string }> };
      expect(manifest.files[0]?.sourceHash).toBe(sha(readFileSync(source)));
      expect(manifest.files[0]).toMatchObject({ originalPath: source, importedAt: manifest.createdAt, sourceSystem: "bank-portal" });
      expect(manifest.files[1]?.sourceSystem).toBe("local-file");
    });
  });
});

describe("the import records which row held the headings and what was above it", () => {
  test("a CSV read with a named heading row", async () => {
    await inTempDir(async (dir) => {
      const source = csv(dir, "a.csv", ["Statement", "Account: x", "Date,Amount", "2026-01-01,5"]);
      const result = await dataIngestTool.run({ sources: [{ path: source, headerRow: 3 }] }) as { parquet: Array<{ header?: Header; columns: Array<{ name: string }> }> };
      expect(result.parquet[0]?.columns.map((column) => column.name)).toEqual(["Date", "Amount"]);
      expect(result.parquet[0]?.header).toEqual({ row: 3, skippedRows: 2, skippedSha256: sha(JSON.stringify([["Statement"], ["Account: x"]])) });
    });
  });

  test("nothing skipped means no hash of skipped text", async () => {
    await inTempDir(async (dir) => {
      const source = csv(dir, "a.csv", ["Date,Amount", "2026-01-01,5"]);
      const result = await dataIngestTool.run({ sources: [{ path: source, headerRow: 1 }] }) as { parquet: Array<{ header?: Header }> };
      expect(result.parquet[0]?.header).toEqual({ row: 1, skippedRows: 0 });
    });
  });
});

describe("a new flow that loads files must check their shape", () => {
  const tools: Record<string, unknown> = { "data.ingest": dataIngestTool, "data.contract": dataContractTool };
  const lookup = { get: (name: string) => tools[name] } as Parameters<typeof validateFlowDefinition>[1];
  const flow = (steps: Array<{ id: string; op: string; input: Record<string, unknown> }>) => ({ schemaVersion: 1 as const, id: "f", name: "f", version: 1, createdAt: "2026-01-01T00:00:00Z", inputSlots: [], steps });
  const ingest = { id: "load", op: "data.ingest", input: { sources: [{ path: "a.csv", headerRow: 1 }] } };
  const contract = { id: "check", op: "data.contract", input: { snapshotId: "steps.load.snapshotId", table: "a", columns: [{ name: "x" }] } };

  test("loading without a contract is refused, with what to add", () => {
    expect(validateNewFlow(flow([ingest]), lookup).join(" ")).toContain("never checks their shape");
  });

  test("the refusal says how to write the contract, and to leave the type out unless it is stable", () => {
    const message = validateNewFlow(flow([ingest]), lookup).join(" ");
    expect(message).toContain("data.contract");
    expect(message).toContain("Leave out type");
  });

  test("loading with a contract step is accepted", () => {
    expect(validateNewFlow(flow([ingest, contract]), lookup).filter((error) => error.includes("shape"))).toEqual([]);
  });

  test("a flow frozen earlier without one still runs: run-time validation does not apply the rule", () => {
    expect(validateFlowDefinition(flow([ingest]), lookup).filter((error) => error.includes("shape"))).toEqual([]);
  });
});

describe("a file whose shape changed fails visibly instead of producing wrong numbers", () => {
  test("the contract passes on the shape it was written for and stops on a renamed column", async () => {
    await inTempDir(async (dir) => {
      const march = csv(dir, "march.csv", ["Date,Amount", "2026-03-01,5"]);
      const april = csv(dir, "april.csv", ["Date,Value", "2026-04-01,7"]);
      const a = await dataIngestTool.run({ sources: [{ path: march, table: "t" }] }) as { snapshotId: string };
      const b = await dataIngestTool.run({ sources: [{ path: april, table: "t" }] }) as { snapshotId: string };
      const columns = [{ name: "Date" }, { name: "Amount" }];
      await dataContractTool.run({ snapshotId: a.snapshotId, table: "t", columns });
      await expect(dataContractTool.run({ snapshotId: b.snapshotId, table: "t", columns })).rejects.toThrow();
    });
  });
});

describe("a contract that lists names only survives a column whose inferred type moves", () => {
  test("whole numbers one month and decimals the next: names-only passes both, a pinned type stops the second", async () => {
    await inTempDir(async (dir) => {
      const march = csv(dir, "march.csv", ["Date,Amount", "2026-03-01,5", "2026-03-02,8"]);
      const april = csv(dir, "april.csv", ["Date,Amount", "2026-04-01,7.5", "2026-04-02,2.25"]);
      const a = await dataIngestTool.run({ sources: [{ path: march, table: "t" }] }) as { snapshotId: string };
      const b = await dataIngestTool.run({ sources: [{ path: april, table: "t" }] }) as { snapshotId: string };
      const namesOnly = [{ name: "Date" }, { name: "Amount" }];
      await dataContractTool.run({ snapshotId: a.snapshotId, table: "t", columns: namesOnly });
      await dataContractTool.run({ snapshotId: b.snapshotId, table: "t", columns: namesOnly });
      await expect(dataContractTool.run({ snapshotId: b.snapshotId, table: "t", columns: [{ name: "Date" }, { name: "Amount", type: "BIGINT" }] })).rejects.toThrow('column "Amount" holds DOUBLE values, not BIGINT');
    });
  });
});
