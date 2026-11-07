import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { MemoryFlowLedger } from "../src/finance/flows/ledger";
import { MemoryFlowRunStore } from "../src/finance/flows/store";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
// @ts-expect-error plain ESM verifier
import { parseVerifyArgs, verifyEvidenceFile } from "../scripts/verify-evidence.mjs";

describe("offline evidence verifier", () => {
  test("accepts a generated JSON evidence pack and rejects a tampered one", async () => {
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
    const flow: FlowDefinition = {
      schemaVersion: 1, id: "verifier", name: "Verifier", version: 1, createdAt: "2026-10-31T00:00:00.000Z", inputSlots: [],
      steps: [{ id: "read", op: "table.read", input: { content: "a\n1" } }],
    };
    const run = await runFlow(flow, {}, { tools: registry, runStore, ledger, randomId: () => "verify" });
    const dir = mkdtempSync(join(tmpdir(), "yoraito-verifier-"));
    try {
      const path = join(dir, "evidence.json");
      await registry.call("finance.flow.evidence_export", { runId: run.manifest!.runId, path, format: "json" });
      const result = await verifyEvidenceFile(path) as { ok: boolean; runId: string; manifestHashOk: boolean; lineageEntries: number };
      expect(result.ok).toBe(true);
      expect(result.runId).toBe(run.manifest!.runId);
      expect(result.manifestHashOk).toBe(true);
      expect(result.lineageEntries).toBe(0);
      const tampered = JSON.parse(readFileSync(path, "utf8"));
      tampered.ledger[0].data = { changed: true };
      const tamperedPath = join(dir, "tampered.json");
      writeFileSync(tamperedPath, JSON.stringify(tampered));
      const bad = await verifyEvidenceFile(tamperedPath) as { ok: boolean; chain: { ok: boolean } };
      expect(bad.ok).toBe(false);
      expect(bad.chain.ok).toBe(false);
      const tamperedManifest = JSON.parse(readFileSync(path, "utf8"));
      tamperedManifest.run.finishedAt = "2026-01-01T00:00:00.000Z";
      const tamperedManifestPath = join(dir, "tampered-manifest.json");
      writeFileSync(tamperedManifestPath, JSON.stringify(tamperedManifest));
      const badManifest = await verifyEvidenceFile(tamperedManifestPath) as { ok: boolean; manifestHashOk: boolean };
      expect(badManifest.ok).toBe(false);
      expect(badManifest.manifestHashOk).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("exports data lineage in the evidence pack", async () => {
    const saved = process.env.YORAITO_DATA_DIR;
    const dataDir = mkdtempSync(join(tmpdir(), "yoraito-verifier-data-"));
    process.env.YORAITO_DATA_DIR = join(dataDir, "data");
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const dir = mkdtempSync(join(tmpdir(), "yoraito-verifier-lineage-"));
    try {
      const source = join(dir, "orders.csv");
      writeFileSync(source, "id,amount\n1,100\n2,200\n");
      await dataSnapshotTool.run({ snapshotId: "sep", entity: "Reference", period: "2026-09", sourceFiles: [{ path: source }] });
      await dataParquetTool.run({ snapshotId: "sep", file: "01-orders.csv", table: "orders" });
      const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
      const flow: FlowDefinition = {
        schemaVersion: 1, id: "verifier-lineage", name: "Verifier lineage", version: 1, createdAt: "2026-11-03T00:00:00.000Z",
        inputSlots: [{ name: "snapshotId", label: "Snapshot", required: true }],
        steps: [{ id: "query", op: "query.duckdb", input: { snapshotId: "{{inputs.snapshotId}}", sql: "select id, amount from orders order by id" } }],
      };
      const run = await runFlow(flow, { snapshotId: "sep" }, { tools: registry, runStore, ledger, randomId: () => "lineage" });
      expect(run.status, run.error).toBe("ok");
      const path = join(dir, "evidence.json");
      await registry.call("finance.flow.evidence_export", { runId: run.manifest!.runId, path, format: "json" });
      const result = await verifyEvidenceFile(path) as { ok: boolean; lineageEntries: number };
      expect(result.ok).toBe(true);
      expect(result.lineageEntries).toBe(1);
      const pack = JSON.parse(readFileSync(path, "utf8")) as { lineage: Array<{ snapshotId: string; rowLineage: { granularity: string }; columnLineage: Array<{ result: string }> }> };
      expect(pack.lineage[0]?.snapshotId).toBe("sep");
      expect(pack.lineage[0]?.rowLineage.granularity).toBe("row");
      expect(pack.lineage[0]?.columnLineage.map((entry) => entry.result)).toEqual(["id", "amount"]);
    } finally {
      if (saved === undefined) delete process.env.YORAITO_DATA_DIR; else process.env.YORAITO_DATA_DIR = saved;
      rmSync(dir, { recursive: true, force: true });
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe("verify-evidence command line", () => {
  test("a path alone is enough: the trusted key is optional", () => {
    expect(parseVerifyArgs(["pack.json"])).toEqual({ path: "pack.json", trustedKey: undefined });
  });

  test("the key can come before or after the path, and its value is never taken for the path", () => {
    expect(parseVerifyArgs(["pack.json", "--trusted-key", "abc123"])).toEqual({ path: "pack.json", trustedKey: "abc123" });
    expect(parseVerifyArgs(["--trusted-key", "abc123", "pack.json"])).toEqual({ path: "pack.json", trustedKey: "abc123" });
  });

  test("no path, or a key flag with no value, is refused", () => {
    expect(parseVerifyArgs([])).toBeNull();
    expect(parseVerifyArgs(["--trusted-key", "abc123"])).toBeNull();
    expect(parseVerifyArgs(["pack.json", "--trusted-key"])).toBeNull();
  });
});
