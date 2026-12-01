import { describe, expect, test } from "bun:test";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { hashFlow, runFlow, validateFlowDefinition, type FlowDefinition } from "../src/finance/flows";

const orders = [
  "Acme Research",
  "February 2026",
  "",
  "Order ID,Paid At,Payment Method,Subtotal,Delivery Status",
  "1,2026-02-01,quantum,100,delivered",
  "2,2026-02-02,bitcoin,200,undelivered",
  "2,2026-02-02,bitcoin,200,undelivered",
].join("\n");

function flow(): FlowDefinition {
  return {
    schemaVersion: 1,
    id: "test-revenue",
    name: "Test revenue working",
    version: 1,
    createdAt: "2026-10-31T00:00:00.000Z",
    inputSlots: [
      { name: "orders", label: "Orders", required: true, shape: ["Order ID", "Paid At", "Payment Method", "Subtotal", "Delivery Status"] },
    ],
    steps: [
      { id: "read", op: "table.read", input: { content: "{{inputs.orders}}", headerRow: 3 } },
      { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { "Order ID": "order_id", "Paid At": "paid_at", "Payment Method": "method", Subtotal: "subtotal", "Delivery Status": "status" } } },
      { id: "deduped", op: "table.dedupe", needs: ["mapped"], input: { table: "{{steps.mapped}}", key: "order_id" } },
      { id: "grouped", op: "table.group", needs: ["deduped"], input: { table: "{{steps.deduped.table}}", by: ["method"], aggregates: [{ column: "subtotal", op: "sum", as: "revenue" }] } },
      { id: "total", op: "table.group", needs: ["grouped"], input: { table: "{{steps.grouped}}", by: [], aggregates: [{ column: "revenue", op: "sum", as: "revenue" }] } },
      { id: "check", op: "check.equals", needs: ["total"], input: { label: "revenue total", actual: "{{steps.total.rows.0.revenue}}", expected: 300 } },
    ],
  };
}

describe("flow runner", () => {
  test("runs a deterministic flow with hashes and step receipts", async () => {
    const registry = createFinanceToolRegistry();
    const definition = flow();
    const frozen = { ...definition, frozenHash: await hashFlow(definition) };
    const result = await runFlow(frozen, { orders }, { tools: registry, randomId: () => "test" });
    expect(result.status).toBe("ok");
    expect(result.manifest?.steps).toHaveLength(6);
    expect(result.manifest?.steps.every((step) => step.inputHash.length === 64 && step.outputHash.length === 64)).toBe(true);
    expect(result.manifest?.outputs.check).toMatchObject({ ok: true, actual: 300 });
    expect(result.manifest?.runHash).toHaveLength(64);
  });

  test("pauses on a changed frozen hash", async () => {
    const registry = createFinanceToolRegistry();
    const definition = { ...flow(), frozenHash: "0".repeat(64) };
    const result = await runFlow(definition, { orders }, { tools: registry });
    expect(result.status).toBe("paused");
    expect(result.paused?.reason).toBe("frozen_hash_mismatch");
  });

  test("pauses when an input shape drifts", async () => {
    const registry = createFinanceToolRegistry();
    const result = await runFlow(flow(), { orders, __shape: { orders: ["Order ID", "Payment Method"] } }, { tools: registry });
    expect(result.status).toBe("paused");
    expect(result.paused?.reason).toBe("shape_drift");
  });

  test("fails closed when a deterministic check fails", async () => {
    const registry = createFinanceToolRegistry();
    const definition = flow();
    definition.steps[5]!.input.expected = 999;
    const result = await runFlow(definition, { orders }, { tools: registry });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("expected 999");
    expect(result.manifest?.steps).toHaveLength(5);
  });

  test("rejects a write without an approval gate", async () => {
    const registry = createFinanceToolRegistry();
    const definition = flow();
    definition.steps.push({ id: "post", op: "finance.quickbooks.journal_post", needs: ["check"], input: {} });
    const errors = validateFlowDefinition(definition, registry);
    expect(errors.some((error) => error.includes("approval gate"))).toBe(true);
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileFlowRunStore, FileFlowStore } from "../src/finance/flows";

describe("flow persistence", () => {
  test("freezes, stores, and replays a flow through the registry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-flow-"));
    try {
      const flowStore = new FileFlowStore(join(dir, "flows"));
      const runStore = new FileFlowRunStore(join(dir, "runs"));
      const registry = createFinanceToolRegistry({ flowStore, flowRunStore: runStore });
      const definition = flow();
      const frozen = await registry.call("finance.flow.freeze", { flow: definition }) as { hash: string };
      expect(frozen.hash).toHaveLength(64);

      const stored = await registry.call("finance.flow.get", { id: "test-revenue" }) as FlowDefinition;
      expect(stored.frozenHash).toBe(frozen.hash);
      const result = await registry.call("finance.flow.run_stored", {
        id: "test-revenue",
        inputs: { orders },
      }) as { status: string; manifest: { runId: string } };
      expect(result.status).toBe("ok");
      expect(await runStore.get(result.manifest.runId)).not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Elite revenue flow fixture", () => {
  test("runs the checked-in flow and produces a workbook", async () => {
    const { readFileSync } = await import("node:fs");
    const definition = JSON.parse(readFileSync(join(import.meta.dir, "../test-fixtures/flows/revenue-scenario.flow.json"), "utf8")) as FlowDefinition;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-elite-flow-"));
    try {
      const registry = createFinanceToolRegistry();
      const frozen = { ...definition, frozenHash: await hashFlow(definition) };
      const result = await runFlow(frozen, { orders, outputPath: join(dir, "revenue-scenario.xlsx") }, { tools: registry, randomId: () => "revenue" });
      expect(result.status).toBe("ok");
      expect(result.manifest?.outputs.workbook).toMatchObject({ path: join(dir, "revenue-scenario.xlsx") });
      expect(readFileSync(join(dir, "revenue-scenario.xlsx")).byteLength).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { z } from "zod";
import { defineFinanceTool } from "../src/finance/tools/registry";
import { MemoryFlowApprovalStore } from "../src/finance/flows/approvals";
import { MemoryFlowRunStateStore } from "../src/finance/flows/store";
import { resumeFlow } from "../src/finance/flows";

describe("flow approval and resume", () => {
  test("pauses before a write, binds the payload, approves, and resumes", async () => {
    let writes = 0;
    const registry = createFinanceToolRegistry();
    registry.register(defineFinanceTool({
      name: "test.write",
      title: "Test write",
      description: "Test-only write operation.",
      category: "workflow",
      sideEffect: "write",
      exposure: "internal",
      inputSchema: z.object({ value: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
      async run() { writes += 1; return { ok: true }; },
    }));
    const stateStore = new MemoryFlowRunStateStore();
    const approvals = new MemoryFlowApprovalStore();
    const definition: FlowDefinition = {
      schemaVersion: 1,
      id: "approval-flow",
      name: "Approval flow",
      version: 1,
      createdAt: "2026-10-31T00:00:00.000Z",
      inputSlots: [{ name: "value", label: "Value", required: true }],
      steps: [{ id: "write", op: "test.write", approval: { action: "test.write", summary: "Approve test write" }, input: { value: "{{inputs.value}}" } }],
    };
    const first = await runFlow(definition, { value: "post-me" }, { tools: registry, stateStore, approvals, randomId: () => "approval" });
    expect(first.status).toBe("paused");
    expect(first.paused?.approvalId).toBeTruthy();
    expect(writes).toBe(0);
    const state = await stateStore.get("run_approval");
    expect(state?.pending?.stepId).toBe("write");
    await approvals.approve(first.paused!.approvalId!, "reviewer");
    const resumed = await resumeFlow(state!, first.paused!.approvalId!, { tools: registry, stateStore, approvals });
    expect(resumed.status).toBe("ok");
    expect(writes).toBe(1);
    expect(await stateStore.get("run_approval")).toBeNull();
  });
});

import { FileFlowApprovalStore } from "../src/finance/flows/approvals";

describe("flow approvals persist", () => {
  test("survives a new store instance and verifies the payload", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-approvals-"));
    try {
      const first = new FileFlowApprovalStore(dir);
      const created = await first.create({ runId: "run_persist", stepId: "write", action: "test.write", summary: "Persist", payload: { value: 1 }, proposedBy: "agent" });
      const second = new FileFlowApprovalStore(dir);
      expect(await second.get(created.id)).toMatchObject({ id: created.id, status: "pending" });
      const approved = await second.approve(created.id, "reviewer");
      expect(approved.status).toBe("approved");
      expect(approved.payloadHash).toBe(created.payloadHash);
      await expect(second.verify(created.id, "run_persist", "write", "0".repeat(64))).rejects.toThrow(
        "does not match",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("flow DAG scheduling", () => {
  test("executes a dependency before a step declared earlier", async () => {
    const registry = createFinanceToolRegistry();
    const definition: FlowDefinition = {
      schemaVersion: 1,
      id: "dag-order",
      name: "DAG order",
      version: 1,
      createdAt: "2026-10-31T00:00:00.000Z",
      inputSlots: [{ name: "content", label: "CSV", required: true }],
      steps: [
        { id: "check", op: "check.equals", needs: ["read"], input: { label: "rows", actual: 2, expected: 2 } },
        { id: "read", op: "table.read", input: { content: "{{inputs.content}}" } },
      ],
    };
    expect(validateFlowDefinition(definition, registry)).toEqual([]);
    const result = await runFlow(definition, { content: "a,b\n1,2\n3,4" }, { tools: registry });
    expect(result.status).toBe("ok");
    expect(result.manifest?.steps.map((step) => step.stepId)).toEqual(["read", "check"]);
  });

  test("rejects a dependency cycle", () => {
    const registry = createFinanceToolRegistry();
    const definition = flow();
    definition.steps = [
      { id: "a", op: "table.read", needs: ["b"], input: { content: "a\n1" } },
      { id: "b", op: "table.read", needs: ["a"], input: { content: "a\n1" } },
    ];
    expect(validateFlowDefinition(definition, registry).some((error) => error.includes("Cycle detected"))).toBe(true);
  });
});

import { FileFlowLedger, MemoryFlowLedger, verifyEvents } from "../src/finance/flows/ledger";

describe("flow ledger", () => {
  test("hash-chains run and step events and detects tampering", async () => {
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry();
    const result = await runFlow(flow(), { orders }, { tools: registry, ledger });
    expect(result.status).toBe("ok");
    const events = await ledger.read();
    expect(events.map((event) => event.type)).toEqual(["run.started", "step.completed", "step.completed", "step.completed", "step.completed", "step.completed", "step.completed", "run.completed"]);
    expect((await ledger.verify()).ok).toBe(true);
    const tampered = structuredClone(events);
    tampered[0]!.data = { changed: true };
    expect((await verifyEvents(tampered)).ok).toBe(false);
  });

  test("persists a file ledger across instances", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-ledger-"));
    try {
      const path = join(dir, "ledger.jsonl");
      const first = new FileFlowLedger(path);
      await first.append({ runId: "run_1", type: "run.started", data: { flowId: "x" }, at: "2026-10-31T00:00:00.000Z" });
      const second = new FileFlowLedger(path);
      await second.append({ runId: "run_1", type: "run.completed", data: { runHash: "abc" }, at: "2026-10-31T00:00:01.000Z" });
      const events = await second.read();
      expect(events).toHaveLength(2);
      expect(events[1]?.prevHash).toBe(events[0]?.hash);
      expect((await second.verify()).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { MemoryFlowReplayStore } from "../src/finance/flows/replay";

describe("flow replay cache", () => {
  test("reuses deterministic step outputs and never replays writes", async () => {
    const registry = createFinanceToolRegistry();
    const replay = new MemoryFlowReplayStore();
    const definition = flow();
    const first = await runFlow(definition, { orders }, { tools: registry, replay, randomId: () => "cache-a" });
    const second = await runFlow(definition, { orders }, { tools: registry, replay, randomId: () => "cache-b" });
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    expect(first.manifest?.steps.every((step) => step.mode === "executed")).toBe(true);
    expect(second.manifest?.steps.every((step) => step.mode === "cached")).toBe(true);
    expect(first.manifest?.runHash).not.toBe(second.manifest?.runHash);
  });
});

import { MemoryFlowLedger } from "../src/finance/flows/ledger";
import { MemoryFlowRunStore } from "../src/finance/flows/store";

describe("flow evidence", () => {
  test("returns the manifest, ledger, and verifies the chain", async () => {
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
    const result = await runFlow(flow(), { orders }, { tools: registry, runStore, ledger, randomId: () => "evidence" });
    expect(result.status).toBe("ok");
    const evidence = await registry.call("finance.flow.evidence", { runId: result.manifest!.runId }) as {
      run: { runId: string };
      ledger: unknown[];
      verified: boolean;
    };
    expect(evidence.run.runId).toBe(result.manifest!.runId);
    expect(evidence.ledger.length).toBeGreaterThan(0);
    expect(evidence.verified).toBe(true);
    const verify = await registry.call("finance.flow.verify", {}) as { ok: boolean; events: number };
    expect(verify.ok).toBe(true);
    expect(verify.events).toBe(evidence.ledger.length);
  });
});

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

describe("flow evidence export", () => {
  test("writes a hashed evidence pack", async () => {
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
    const result = await runFlow(flow(), { orders }, { tools: registry, runStore, ledger, randomId: () => "export" });
    const dir = mkdtempSync(join(tmpdir(), "yoraito-evidence-"));
    try {
      const path = join(dir, "evidence.json");
      const exported = await registry.call("finance.flow.evidence_export", { runId: result.manifest!.runId, path }) as { sha256: string; events: number };
      expect(exported.sha256).toHaveLength(64);
      expect(exported.events).toBeGreaterThan(0);
      expect(existsSync(path)).toBe(true);
      expect(JSON.parse(readFileSync(path, "utf8")).run.runId).toBe(result.manifest!.runId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { listZipEntries } from "@openwork/workbook";

describe("flow evidence zip", () => {
  test("writes a ZIP evidence pack with manifest, approvals, ledger, and verification", async () => {
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
    const result = await runFlow(flow(), { orders }, { tools: registry, runStore, ledger, randomId: () => "zip" });
    const dir = mkdtempSync(join(tmpdir(), "yoraito-evidence-zip-"));
    try {
      const path = join(dir, "evidence.zip");
      const exported = await registry.call("finance.flow.evidence_export", { runId: result.manifest!.runId, path, format: "zip" }) as { sha256: string; events: number };
      expect(exported.sha256).toHaveLength(64);
      expect(exported.events).toBeGreaterThan(0);
      const entries = await listZipEntries(readFileSync(path));
      expect(entries.map((entry) => entry.name).sort()).toEqual(["approvals.json", "ledger.jsonl", "lineage.json", "manifest.json", "verification.json"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("no free numbers", () => {
  test("fails a workbook write containing a literal number", async () => {
    const registry = createFinanceToolRegistry();
    const definition: FlowDefinition = {
      schemaVersion: 1,
      id: "literal-number",
      name: "Literal number",
      version: 1,
      createdAt: "2026-10-31T00:00:00.000Z",
      inputSlots: [],
      steps: [{ id: "write", op: "workbook.write", input: { path: "/tmp/should-not-write.xlsx", sheets: [{ name: "Bad", rows: [["total", 42]] }] } }],
    };
    const result = await runFlow(definition, {}, { tools: registry });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("Unbound numeric value");
  });
});

type Frozen = { id: string; version: number; hash: string; status?: string; approvalId?: string };

/** Freeze a change the way a person and the agent do: the change waits for approval, a person approves it, then it is saved. */
async function freezeChange(registry: ReturnType<typeof createFinanceToolRegistry>, changed: FlowDefinition): Promise<Frozen> {
  const pending = await registry.call("finance.flow.freeze", { flow: changed }) as Frozen;
  expect(pending.status).toBe("pending_approval");
  await registry.call("finance.flow.approve", { approvalId: pending.approvalId, approver: "Priya" });
  return await registry.call("finance.flow.freeze", { flow: changed, approvalId: pending.approvalId }) as Frozen;
}

describe("flow versioning", () => {
  test("freezing a changed flow creates a new version instead of overwriting, after a person approves it", async () => {
    const registry = createFinanceToolRegistry();
    const first = flow();
    const one = await registry.call("finance.flow.freeze", { flow: first }) as Frozen;
    const changed = { ...first, steps: first.steps.map((step) => step.id === "check" ? { ...step, input: { ...step.input, expected: 301 } } : step) };
    const two = await freezeChange(registry, changed);
    expect(one.version).toBe(1);
    expect(two.version).toBe(2);
    expect(two.status).toBe("frozen");
    const stored = await registry.call("finance.flow.list", {}) as FlowDefinition[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.version).toBe(2);
  });

  test("a changed flow is not saved until a person approves it, and the approval names the flow, version and hash", async () => {
    const registry = createFinanceToolRegistry();
    const first = flow();
    await registry.call("finance.flow.freeze", { flow: first });
    const changed = { ...first, name: "Test revenue working (changed)" };
    const pending = await registry.call("finance.flow.freeze", { flow: changed }) as Frozen;
    expect(pending).toMatchObject({ status: "pending_approval", version: 2 });
    expect((await registry.call("finance.flow.get", { id: first.id }) as FlowDefinition).version).toBe(1);
    const approvals = await registry.call("finance.flow.approvals", {}) as Array<{ id: string; flow?: { id: string; version: number; hash: string } }>;
    expect(approvals.find((approval) => approval.id === pending.approvalId)?.flow).toEqual({ id: first.id, version: 2, hash: pending.hash });
    // Not approved yet: refused, with the reason, and still version 1.
    await expect(registry.call("finance.flow.freeze", { flow: changed, approvalId: pending.approvalId })).rejects.toThrow("A person has to approve it");
    // The agent that proposed it cannot approve it.
    await expect(registry.call("finance.flow.approve", { approvalId: pending.approvalId, approver: "agent" })).rejects.toThrow("proposer cannot approve");
    expect((await registry.call("finance.flow.get", { id: first.id }) as FlowDefinition).version).toBe(1);
  });

  test("an approval does not carry over to a different change", async () => {
    const registry = createFinanceToolRegistry();
    const first = flow();
    await registry.call("finance.flow.freeze", { flow: first });
    const changed = { ...first, name: "Changed once" };
    const pending = await registry.call("finance.flow.freeze", { flow: changed }) as Frozen;
    await registry.call("finance.flow.approve", { approvalId: pending.approvalId, approver: "Priya" });
    const other = { ...first, name: "Changed differently" };
    await expect(registry.call("finance.flow.freeze", { flow: other, approvalId: pending.approvalId })).rejects.toThrow("given for a different flow or version");
    expect((await registry.call("finance.flow.get", { id: first.id }) as FlowDefinition).version).toBe(1);
  });

  test("the new version's frozen hash is the hash of what was saved, so it can run", async () => {
    const registry = createFinanceToolRegistry();
    const first = flow();
    await registry.call("finance.flow.freeze", { flow: first });
    const changed = { ...first, name: "Test revenue working (changed)" };
    const two = await freezeChange(registry, changed);
    const stored = await registry.call("finance.flow.get", { id: first.id }) as FlowDefinition;
    expect(stored.version).toBe(2);
    expect(stored.frozenHash).toBe(await hashFlow(stored));
    expect(two.hash).toBe(stored.frozenHash);
    // Freezing the same flow again keeps the version and the hash, and needs no new approval.
    const again = await registry.call("finance.flow.freeze", { flow: changed }) as Frozen;
    expect(again.version).toBe(2);
    expect(again.hash).toBe(two.hash);
  });

  test("the hash shown by draft is the hash freeze stores, for a new flow and for a changed one", async () => {
    const registry = createFinanceToolRegistry();
    const first = flow();
    const draftOne = await registry.call("finance.flow.draft", { flow: first, save: false }) as { hash: string };
    const one = await registry.call("finance.flow.freeze", { flow: first }) as Frozen;
    expect(draftOne.hash).toBe(one.hash);

    // The same flow resubmitted at version 1 is saved as version 2 once it differs; draft has to predict that.
    const changed = { ...first, name: "Test revenue working (changed)" };
    const draftTwo = await registry.call("finance.flow.draft", { flow: changed, save: false }) as { hash: string };
    const two = await freezeChange(registry, changed);
    expect(two.version).toBe(2);
    expect(draftTwo.hash).toBe(two.hash);
  });
});

import { documentExtractTool } from "../src/finance/operations";

describe("flow evidence PDF", () => {
  test("writes a readable PDF evidence pack", async () => {
    const runStore = new MemoryFlowRunStore();
    const ledger = new MemoryFlowLedger();
    const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
    const result = await runFlow(flow(), { orders }, { tools: registry, runStore, ledger, randomId: () => "pdf" });
    const dir = mkdtempSync(join(tmpdir(), "yoraito-evidence-pdf-"));
    try {
      const path = join(dir, "evidence.pdf");
      const exported = await registry.call("finance.flow.evidence_export", { runId: result.manifest!.runId, path, format: "pdf" }) as { sha256: string };
      expect(exported.sha256).toHaveLength(64);
      const extracted = await documentExtractTool.run({ path, format: "pdf" }) as { text: string };
      expect(extracted.text).toContain("Yoraito flow evidence pack");
      expect(extracted.text).toContain(result.manifest!.runId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { MemoryFlowDraftStore } from "../src/finance/flows/store";

describe("flow drafts", () => {
  test("saves a valid draft and lists it for review", async () => {
    const drafts = new MemoryFlowDraftStore();
    const registry = createFinanceToolRegistry({ flowDraftStore: drafts });
    const draft = flow();
    const result = await registry.call("finance.flow.draft", { flow: draft }) as { ok: boolean };
    expect(result.ok).toBe(true);
    const listed = await registry.call("finance.flow.drafts", {}) as FlowDefinition[];
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(draft.id);
  });
});

describe("flow repair", () => {
  test("creates a new draft version with a step patch", async () => {
    const registry = createFinanceToolRegistry();
    const result = await registry.call("finance.flow.repair", {
      flow: flow(),
      stepId: "read",
      patch: { headerRow: 2 },
    }) as { flow: FlowDefinition; errors: string[] };
    expect(result.errors).toEqual([]);
    expect(result.flow.version).toBe(2);
    expect(result.flow.steps.find((step) => step.id === "read")?.input.headerRow).toBe(2);
  });
});

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("flow replay cache and the files a step names", () => {
  // Reads the orders from a file and writes the revenue total to a workbook, as a monthly flow does.
  function fileFlow(dir: string): FlowDefinition {
    const steps = flow().steps.filter((step) => step.id !== "check" && step.id !== "read");
    return {
      ...flow(),
      id: "test-revenue-file",
      inputSlots: [{ name: "orders", label: "Orders file", required: true }],
      steps: [
        { id: "read", op: "table.read", input: { path: "{{inputs.orders}}", headerRow: 3 } },
        ...steps,
        { id: "book", op: "workbook.write", needs: ["total"], input: { path: join(dir, "Revenue.xlsx"), sheets: [{ name: "Total", rows: [["Revenue"], ["{{steps.total.rows.0.revenue}}"]] }] } },
      ],
    };
  }

  test("a file saved again at the same path is read again, not replayed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flow-replay-"));
    try {
      const file = join(dir, "orders.csv");
      writeFileSync(file, orders);
      const registry = createFinanceToolRegistry();
      const replay = new MemoryFlowReplayStore();
      const definition = fileFlow(dir);
      const first = await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "f1" });
      const second = await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "f2" });
      expect(first.status).toBe("ok");
      expect(second.manifest?.steps.find((s) => s.stepId === "read")?.mode).toBe("cached");
      expect((second.manifest?.outputs.total as { rows: Array<{ revenue: number }> }).rows[0]!.revenue).toBe(300);
      // Next month's file, saved over the same path: a new order for 50.
      writeFileSync(file, `${orders}\n3,2026-03-01,quantum,50,delivered`);
      const third = await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "f3" });
      expect(third.manifest?.steps.find((s) => s.stepId === "read")?.mode).toBe("executed");
      expect((third.manifest?.outputs.total as { rows: Array<{ revenue: number }> }).rows[0]!.revenue).toBe(350);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a step that wrote a file is run again when the file is gone or was changed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flow-replay-"));
    try {
      const file = join(dir, "orders.csv");
      writeFileSync(file, orders);
      const registry = createFinanceToolRegistry();
      const replay = new MemoryFlowReplayStore();
      const definition = fileFlow(dir);
      const book = join(dir, "Revenue.xlsx");
      await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "w1" });
      expect(existsSync(book)).toBe(true);
      rmSync(book);
      const again = await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "w2" });
      expect(again.manifest?.steps.find((s) => s.stepId === "book")?.mode).toBe("executed");
      expect(existsSync(book)).toBe(true);
      writeFileSync(book, "someone saved over it");
      const third = await runFlow(definition, { orders: file }, { tools: registry, replay, randomId: () => "w3" });
      expect(third.manifest?.steps.find((s) => s.stepId === "book")?.mode).toBe("executed");
      // The steps that read nothing from disk still come from the cache.
      expect(third.manifest?.steps.find((s) => s.stepId === "grouped")?.mode).toBe("cached");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
