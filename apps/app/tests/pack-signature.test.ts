import { afterEach, describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { canonicalJson, keyIdOf, loadOrCreatePackKey, signPackPayload, verifyPackSignature, type PackSignedPayload } from "../src/finance/actor/pack-signature";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { MemoryFlowLedger } from "../src/finance/flows/ledger";
import { MemoryFlowRunStore } from "../src/finance/flows/store";
// @ts-expect-error plain ESM verifier
import { verifyEvidenceFile } from "../scripts/verify-evidence.mjs";

type Verdict = { ok: boolean; signature: { signed: boolean; valid: boolean; keyId: string | null; trusted: boolean | null } };

const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])])) : value;
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");

const flow = (id: string): FlowDefinition => ({
  schemaVersion: 1, id, name: id, version: 1, createdAt: "2026-11-06T00:00:00.000Z", inputSlots: [],
  steps: [{ id: "a", op: "table.read", input: { content: "x\n1\n2" } }, { id: "b", op: "table.read", input: { content: "y\n3" } }],
});

const saved = process.env.YORAITO_PACK_SIGNING_KEY_DIR;
afterEach(() => { if (saved === undefined) delete process.env.YORAITO_PACK_SIGNING_KEY_DIR; else process.env.YORAITO_PACK_SIGNING_KEY_DIR = saved; });

async function exportPack(format: "json" | "zip" = "json", keyDir?: string) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-sig-"));
  if (keyDir) process.env.YORAITO_PACK_SIGNING_KEY_DIR = keyDir; else delete process.env.YORAITO_PACK_SIGNING_KEY_DIR;
  const runStore = new MemoryFlowRunStore(), ledger = new MemoryFlowLedger();
  const registry = createFinanceToolRegistry({ flowRunStore: runStore, flowLedger: ledger });
  await runFlow(flow("first"), {}, { tools: registry, runStore, ledger, randomId: () => "one" });
  const run = await runFlow(flow("second"), {}, { tools: registry, runStore, ledger, randomId: () => "two" });
  const path = join(dir, `pack.${format}`);
  await registry.call("finance.flow.evidence_export", { runId: run.manifest!.runId, path, format });
  return { dir, path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("signing key", () => {
  test("is created once, kept private, and reused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-key-"));
    try {
      const first = await loadOrCreatePackKey(dir), second = await loadOrCreatePackKey(dir);
      expect(second.keyId).toBe(first.keyId);
      expect(first.keyId).toMatch(/^[0-9a-f]{32}$/);
      expect(existsSync(join(dir, "pack-signing.key"))).toBe(true);
      expect(readFileSync(join(dir, "pack-signing.pub"), "utf8")).toContain("BEGIN PUBLIC KEY");
      expect(readFileSync(join(dir, "pack-signing.pub"), "utf8")).not.toContain("PRIVATE");
      if (process.platform !== "win32") expect(statSync(join(dir, "pack-signing.key")).mode & 0o077).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a signature covers the payload exactly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-key-"));
    try {
      const payload: PackSignedPayload = { v: 1, runId: "r1", runHash: "h1", ledger: { events: 4, head: "abc" }, closingEventHash: "def" };
      const signature = await signPackPayload(dir, payload);
      expect(await verifyPackSignature(signature, payload)).toBe(true);
      for (const changed of [{ ...payload, runHash: "h2" }, { ...payload, ledger: { events: 3, head: "abc" } }, { ...payload, closingEventHash: null }, { ...payload, runId: "r2" }]) {
        expect(await verifyPackSignature(signature, changed)).toBe(false);
      }
      expect(await verifyPackSignature({ ...signature, value: Buffer.from("not a signature").toString("base64") }, payload)).toBe(false);
      expect(await verifyPackSignature({ ...signature, keyId: "0".repeat(32) }, payload)).toBe(false);
      expect(await keyIdOf(signature.publicKey)).toBe(signature.keyId);
      expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("signed evidence packs", () => {
  test("JSON and ZIP packs carry a valid signature and report the signer", async () => {
    const keyDir = mkdtempSync(join(tmpdir(), "yoraito-key-"));
    try {
      for (const format of ["json", "zip"] as const) {
        const pack = await exportPack(format, keyDir);
        try {
          const verdict = await verifyEvidenceFile(pack.path) as Verdict;
          expect(verdict.ok).toBe(true);
          expect(verdict.signature).toMatchObject({ signed: true, valid: true, trusted: null });
          expect(verdict.signature.keyId).toBe((await loadOrCreatePackKey(keyDir)).keyId);
        } finally { pack.cleanup(); }
      }
    } finally { rmSync(keyDir, { recursive: true, force: true }); }
  });

  test("a trusted key id or public key file accepts the right signer and rejects any other", async () => {
    const keyDir = mkdtempSync(join(tmpdir(), "yoraito-key-"));
    try {
      const pack = await exportPack("json", keyDir);
      try {
        const right = (await loadOrCreatePackKey(keyDir)).keyId;
        expect((await verifyEvidenceFile(pack.path, { trustedKey: right }) as Verdict).ok).toBe(true);
        expect((await verifyEvidenceFile(pack.path, { trustedKey: join(keyDir, "pack-signing.pub") }) as Verdict).ok).toBe(true);
        const other = await verifyEvidenceFile(pack.path, { trustedKey: "f".repeat(32) }) as Verdict;
        expect(other.ok).toBe(false);
        expect(other.signature).toMatchObject({ valid: true, trusted: false });
      } finally { pack.cleanup(); }
    } finally { rmSync(keyDir, { recursive: true, force: true }); }
  });

  test("a pack made without a signing key still verifies, but says it is unsigned", async () => {
    const pack = await exportPack("json");
    try {
      const verdict = await verifyEvidenceFile(pack.path) as Verdict;
      expect(verdict.ok).toBe(true);
      expect(verdict.signature.signed).toBe(false);
      // ...and it cannot satisfy a caller who names a trusted key.
      expect((await verifyEvidenceFile(pack.path, { trustedKey: "a".repeat(32) }) as Verdict).ok).toBe(false);
    } finally { pack.cleanup(); }
  });

  describe("forgery", () => {
    async function signedPack() {
      const keyDir = mkdtempSync(join(tmpdir(), "yoraito-key-"));
      const pack = await exportPack("json", keyDir);
      const original = JSON.parse(readFileSync(pack.path, "utf8"));
      const check = async (mutate: (p: any) => void | Promise<void>, trustedKey?: string) => {
        const copy = JSON.parse(JSON.stringify(original)); await mutate(copy);
        const file = join(pack.dir, `f-${Math.random().toString(36).slice(2)}.json`);
        writeFileSync(file, JSON.stringify(copy));
        return await verifyEvidenceFile(file, trustedKey ? { trustedKey } : {}) as Verdict;
      };
      return { check, original, keyId: (await loadOrCreatePackKey(keyDir)).keyId, cleanup: () => { pack.cleanup(); rmSync(keyDir, { recursive: true, force: true }); } };
    }
    const rehashChain = (events: any[], from: number) => {
      for (let i = from; i < events.length; i += 1) {
        const e = events[i];
        e.prevHash = i === 0 ? "0".repeat(64) : events[i - 1].hash;
        e.hash = sha({ seq: e.seq, at: e.at, runId: e.runId, type: e.type, data: e.data, prevHash: e.prevHash, ...(e.actor ? { actor: e.actor } : {}) });
      }
    };

    test("rewriting the manifest AND the whole chain, then reusing the old signature, is caught", async () => {
      const { check, cleanup } = await signedPack();
      try {
        const verdict = await check((p) => {
          p.ledger[1].data = { forged: true }; rehashChain(p.ledger, 1);
          // The forger even fixes every hash the manifest holds:
          const closing = p.ledger.at(-1); p.run.ledger = { events: p.run.ledger.events, head: p.ledger[p.run.ledger.events - 1].hash };
          const { runHash, ...body } = p.run; p.run.runHash = sha(body); closing.data = { ...closing.data, runHash: p.run.runHash }; rehashChain(p.ledger, p.ledger.length - 1);
        });
        expect(verdict.ok).toBe(false);
        expect(verdict.signature.valid).toBe(false);
      } finally { cleanup(); }
    });

    test("a forger who signs with their OWN key gets a valid signature but is rejected by the trusted key", async () => {
      const { check, keyId, cleanup } = await signedPack();
      try {
        const forge = async (p: any) => {
          p.ledger[1].data = { forged: true }; rehashChain(p.ledger, 1);
          p.run.ledger = { events: p.run.ledger.events, head: p.ledger[p.run.ledger.events - 1].hash };
          const { runHash, ...body } = p.run; p.run.runHash = sha(body);
          p.ledger.at(-1).data = { ...p.ledger.at(-1).data, runHash: p.run.runHash }; rehashChain(p.ledger, p.ledger.length - 1);
          const pair = generateKeyPairSync("ed25519");
          const publicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
          const payload = { v: 1, runId: p.run.runId, runHash: p.run.runHash, ledger: p.run.ledger, closingEventHash: p.ledger.at(-1).hash };
          p.signature = { alg: "ed25519", keyId: await keyIdOf(publicKey), publicKey, signedAt: "2026-11-06T00:00:00.000Z", value: sign(null, Buffer.from(canonicalJson(payload)), pair.privateKey).toString("base64") };
        };
        const withoutTrust = await check(forge);
        expect(withoutTrust.signature).toMatchObject({ signed: true, valid: true }); // internally consistent: nothing to catch it without a trust anchor
        const withTrust = await check(forge, keyId);
        expect(withTrust.ok).toBe(false);
        expect(withTrust.signature.trusted).toBe(false);
      } finally { cleanup(); }
    });

    test("removing the signature does not pass when a trusted key is required", async () => {
      const { check, keyId, cleanup } = await signedPack();
      try {
        expect((await check((p) => { delete p.signature; })).ok).toBe(true); // an unsigned pack is allowed on its own...
        expect((await check((p) => { delete p.signature; }, keyId)).ok).toBe(false); // ...but not when a signer is required
      } finally { cleanup(); }
    });

    test("swapping in another run's signature is caught", async () => {
      const { check, cleanup } = await signedPack();
      try {
        const verdict = await check((p) => { p.signature.value = Buffer.alloc(64, 1).toString("base64"); });
        expect(verdict.ok).toBe(false);
      } finally { cleanup(); }
    });
  });
});
