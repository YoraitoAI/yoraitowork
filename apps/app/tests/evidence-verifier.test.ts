import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { MemoryFlowLedger } from "../src/finance/flows/ledger";
import { MemoryFlowRunStore } from "../src/finance/flows/store";
// @ts-expect-error plain ESM verifier
import { verifyEvidenceFile } from "../scripts/verify-evidence.mjs";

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
      const result = await verifyEvidenceFile(path) as { ok: boolean; runId: string };
      expect(result.ok).toBe(true);
      expect(result.runId).toBe(run.manifest!.runId);
      const tampered = JSON.parse(readFileSync(path, "utf8"));
      tampered.ledger[0].data = { changed: true };
      const tamperedPath = join(dir, "tampered.json");
      writeFileSync(tamperedPath, JSON.stringify(tampered));
      const bad = await verifyEvidenceFile(tamperedPath) as { ok: boolean; chain: { ok: boolean } };
      expect(bad.ok).toBe(false);
      expect(bad.chain.ok).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
