import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { MemoryFlowLedger } from "../src/finance/flows/ledger";
import { MemoryFlowRunStore } from "../src/finance/flows/store";
// @ts-expect-error plain ESM verifier
import { verifyEvidenceFile } from "../scripts/verify-evidence.mjs";

type Verdict = { ok: boolean; ledgerBound: boolean; chain: { ok: boolean; error?: string } };

const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])])) : value;
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");

/** Recompute every hash from `from` on, as a forger who edited an event would. */
function rehash(events: Array<Record<string, any>>, from: number) {
  for (let i = from; i < events.length; i += 1) {
    const e = events[i]!;
    e.prevHash = i === 0 ? "0".repeat(64) : events[i - 1]!.hash;
    e.hash = sha({ seq: e.seq, at: e.at, runId: e.runId, type: e.type, data: e.data, prevHash: e.prevHash, ...(e.actor ? { actor: e.actor } : {}) });
  }
}

const flow = (id: string): FlowDefinition => ({
  schemaVersion: 1, id, name: id, version: 1, createdAt: "2026-11-06T00:00:00.000Z", inputSlots: [],
  steps: [
    { id: "a", op: "table.read", input: { content: "x\n1\n2" } },
    { id: "b", op: "table.read", input: { content: "y\n3" } },
  ],
});

const envKeys = ["YORAITO_ACTOR_ID", "YORAITO_ACTOR_NAME", "YORAITO_ACTOR_ROLES"] as const;
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
afterEach(() => { for (const key of envKeys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } });

async function setup() {
  const runStore = new MemoryFlowRunStore(), ledger = new MemoryFlowLedger();
  const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
  const dir = mkdtempSync(join(tmpdir(), "yoraito-audit-"));
  return { runStore, ledger, registry, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function exportPack(registry: ReturnType<typeof createFinanceToolRegistry>, runId: string, path: string, format: "json" | "zip" = "json") {
  await registry.call("finance.flow.evidence_export", { runId, path, format });
}

describe("ledger actor attribution", () => {
  test("every event of a run records who ran it, and the actor is covered by the hash", async () => {
    process.env.YORAITO_ACTOR_ID = "actor-1"; process.env.YORAITO_ACTOR_NAME = "Test Preparer"; process.env.YORAITO_ACTOR_ROLES = "preparer";
    const { runStore, ledger, registry, cleanup } = await setup();
    try {
      await runFlow(flow("who"), {}, { tools: registry, runStore, ledger, randomId: () => "who" });
      const events = await ledger.read() as Array<Record<string, any>>;
      expect(events.length).toBeGreaterThan(2);
      for (const event of events) expect(event.actor).toMatchObject({ id: "actor-1", name: "Test Preparer", roles: ["preparer"] });
      expect((await ledger.verify()).ok).toBe(true);
      // Changing the actor on a stored event must break the chain.
      const forged = structuredClone(events); forged[1]!.actor = { id: "someone-else" };
      const { verifyEvents } = await import("../src/finance/flows/ledger");
      expect((await verifyEvents(forged as never)).ok).toBe(false);
    } finally { cleanup(); }
  });

  test("with no actor configured events carry no actor field and still verify", async () => {
    const { runStore, ledger, registry, cleanup } = await setup();
    try {
      await runFlow(flow("anon"), {}, { tools: registry, runStore, ledger, randomId: () => "anon" });
      const events = await ledger.read() as Array<Record<string, any>>;
      expect(events.every((event) => event.actor === undefined)).toBe(true);
      expect((await ledger.verify()).ok).toBe(true);
    } finally { cleanup(); }
  });
});

describe("evidence pack and ledger binding", () => {
  test("a pack for the SECOND run in a shared ledger verifies offline", async () => {
    const { runStore, ledger, registry, dir, cleanup } = await setup();
    try {
      await runFlow(flow("first"), {}, { tools: registry, runStore, ledger, randomId: () => "one" });
      const second = await runFlow(flow("second"), {}, { tools: registry, runStore, ledger, randomId: () => "two" });
      const path = join(dir, "second.json");
      await exportPack(registry, second.manifest!.runId, path);
      const verdict = await verifyEvidenceFile(path) as Verdict;
      expect(verdict.chain.error).toBeUndefined();
      expect(verdict.ok).toBe(true);
      expect(verdict.ledgerBound).toBe(true);
    } finally { cleanup(); }
  });

  test("zip packs verify too", async () => {
    const { runStore, ledger, registry, dir, cleanup } = await setup();
    try {
      await runFlow(flow("first"), {}, { tools: registry, runStore, ledger, randomId: () => "one" });
      const second = await runFlow(flow("second"), {}, { tools: registry, runStore, ledger, randomId: () => "two" });
      const path = join(dir, "second.zip");
      await exportPack(registry, second.manifest!.runId, path, "zip");
      const verdict = await verifyEvidenceFile(path) as Verdict;
      expect(verdict.ok).toBe(true);
      expect(verdict.ledgerBound).toBe(true);
    } finally { cleanup(); }
  });

  describe("tampering", () => {
    async function pack() {
      const ctx = await setup();
      await runFlow(flow("first"), {}, { tools: ctx.registry, runStore: ctx.runStore, ledger: ctx.ledger, randomId: () => "one" });
      const run = await runFlow(flow("second"), {}, { tools: ctx.registry, runStore: ctx.runStore, ledger: ctx.ledger, randomId: () => "two" });
      const path = join(ctx.dir, "p.json");
      await exportPack(ctx.registry, run.manifest!.runId, path);
      const original = JSON.parse(readFileSync(path, "utf8"));
      const verify = async (mutate: (pack: any) => void) => {
        const copy = JSON.parse(JSON.stringify(original)); mutate(copy);
        const file = join(ctx.dir, `t-${Math.random().toString(36).slice(2)}.json`);
        writeFileSync(file, JSON.stringify(copy));
        return await verifyEvidenceFile(file) as Verdict;
      };
      return { verify, cleanup: ctx.cleanup };
    }

    test("truncating the last event is caught", async () => {
      const { verify, cleanup } = await pack();
      try { expect((await verify((p) => { p.ledger.pop(); })).ok).toBe(false); } finally { cleanup(); }
    });

    test("dropping the whole ledger is caught", async () => {
      const { verify, cleanup } = await pack();
      try { expect((await verify((p) => { p.ledger = []; })).ok).toBe(false); } finally { cleanup(); }
    });

    test("editing an event and re-hashing the chain is caught (manifest pins the ledger)", async () => {
      const { verify, cleanup } = await pack();
      try { expect((await verify((p) => { p.ledger[1].data = { forged: true }; rehash(p.ledger, 1); })).ok).toBe(false); } finally { cleanup(); }
    });

    test("plain edits, deletions and reordering are still caught", async () => {
      const { verify, cleanup } = await pack();
      try {
        expect((await verify((p) => { p.ledger[1].data = { forged: true }; })).ok).toBe(false);
        expect((await verify((p) => { p.ledger.splice(1, 1); })).ok).toBe(false);
        expect((await verify((p) => { [p.ledger[1], p.ledger[2]] = [p.ledger[2], p.ledger[1]]; })).ok).toBe(false);
        expect((await verify(() => {})).ok).toBe(true);
      } finally { cleanup(); }
    });

    test("a pack from before the binding existed still verifies but says it is unbound", async () => {
      const { verify, cleanup } = await pack();
      try {
        const verdict = await verify((p) => { delete p.run.ledger; const { runHash, ...body } = p.run; p.run.runHash = sha(body); });
        expect(verdict.ok).toBe(true);
        expect(verdict.ledgerBound).toBe(false);
      } finally { cleanup(); }
    });
  });
});
