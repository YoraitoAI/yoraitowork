import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { listZipEntries, readZipTextEntry, zipEntryMap } from "@openwork/workbook";
import { verifyPackSignature } from "./verify-evidence.signature.mjs";

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}
const sha256 = (value) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");

function verifyLedger(events) {
  let previous = "0".repeat(64);
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.seq !== index + 1) return { ok: false, error: `event ${index}: sequence mismatch` };
    if (event.prevHash !== previous) return { ok: false, error: `event ${event.seq}: previous hash mismatch` };
    if (sha256({ seq: event.seq, at: event.at, runId: event.runId, type: event.type, data: event.data, prevHash: event.prevHash, ...(event.actor ? { actor: event.actor } : {}) }) !== event.hash) {
      return { ok: false, error: `event ${event.seq}: hash mismatch` };
    }
    previous = event.hash;
  }
  return { ok: true, events: events.length, head: previous };
}

/**
 * The manifest pins the ledger as it stood when the run ended (event count + hash of the last event),
 * and the run's closing event carries the manifest's hash. Each vouches for the other, so cutting events
 * off the end, emptying the ledger, or rewriting the middle and re-hashing no longer verifies.
 * Packs from before the pin existed are accepted but reported as unbound.
 */
function verifyBinding(manifest, ledger) {
  const pin = manifest?.ledger;
  if (!pin) return { bound: false, ok: true };
  const pinned = ledger[pin.events - 1];
  if (!pinned || pinned.hash !== pin.head) return { bound: true, ok: false, error: "the ledger does not contain the event the manifest pinned" };
  const closing = ledger.slice(pin.events).find((event) => event.runId === manifest.runId && (event.type === "run.completed" || event.type === "run.failed"));
  if (!closing) return { bound: true, ok: false, error: "the run's closing event is missing from the ledger" };
  if (closing.data?.runHash !== manifest.runHash) return { bound: true, ok: false, error: "the run's closing event does not match the manifest hash" };
  return { bound: true, ok: true };
}

async function readPack(path) {
  const bytes = new Uint8Array(await readFile(path));
  if (path.toLowerCase().endsWith(".zip")) {
    const entries = listZipEntries(bytes);
    const map = zipEntryMap(entries);
    const manifest = JSON.parse(await readZipTextEntry(bytes, map, "manifest.json") ?? "null");
    const lineage = JSON.parse(await readZipTextEntry(bytes, map, "lineage.json") ?? "[]");
    const ledger = (await readZipTextEntry(bytes, map, "ledger.jsonl") ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const verification = JSON.parse(await readZipTextEntry(bytes, map, "verification.json") ?? "null");
    const signatureText = await readZipTextEntry(bytes, map, "signature.json");
    return { manifest, lineage, ledger, verification, ...(signatureText ? { signature: JSON.parse(signatureText) } : {}) };
  }
  const pack = JSON.parse(new TextDecoder().decode(bytes));
  return { manifest: pack.run, lineage: pack.lineage ?? pack.run?.dataEvidence ?? [], ledger: pack.ledger ?? [], verification: pack.verification, signature: pack.signature };
}

export async function verifyEvidenceFile(path, options = {}) {
  const pack = await readPack(path);
  const chain = verifyLedger(pack.ledger);
  const { runHash, ...manifestBody } = pack.manifest ?? {};
  const manifestHashOk = typeof runHash === "string" && sha256(manifestBody) === runHash;
  const binding = verifyBinding(pack.manifest, pack.ledger);
  const signature = await verifyPackSignature(pack, options.trustedKey);
  // A signature that is present must verify. When the caller names a key they trust, the pack must be signed by it:
  // an unsigned pack, or one signed by a different key, then fails.
  const signatureOk = (signature.signed ? signature.valid : true) && (options.trustedKey ? signature.trusted === true : true);
  return {
    ok: Boolean(pack.manifest?.runId) && Boolean(pack.verification?.ok) && chain.ok && manifestHashOk && binding.ok && signatureOk,
    signature,
    ledgerBound: binding.bound,
    ...(binding.error ? { bindingError: binding.error } : {}),
    runId: pack.manifest?.runId ?? null,
    recordedVerification: pack.verification?.ok ?? null,
    manifestHashOk,
    lineageEntries: Array.isArray(pack.lineage) ? pack.lineage.length : 0,
    chain,
  };
}

/**
 * The pack path and, optionally, the key to trust, from the command line. Null when the arguments are not usable.
 * The key is optional: without it the pack's chain, binding and any signature are still checked.
 */
export function parseVerifyArgs(args) {
  const flag = args.indexOf("--trusted-key");
  const trustedKey = flag >= 0 ? args[flag + 1] : undefined;
  // The key's own value must not be mistaken for the path. With no flag there is no such position to skip.
  const keyValueIndex = flag >= 0 ? flag + 1 : -1;
  const path = args.find((arg, index) => !arg.startsWith("--") && index !== keyValueIndex);
  if (!path || (flag >= 0 && !trustedKey)) return null;
  return { path, trustedKey };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const parsed = parseVerifyArgs(process.argv.slice(2));
  if (!parsed) {
    console.error("usage: verify-evidence <evidence.json|evidence.zip> [--trusted-key <32-hex key id | pack-signing.pub>]");
    process.exit(2);
  }
  const { path, trustedKey } = parsed;
  try {
    const result = await verifyEvidenceFile(path, { trustedKey });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  }
}
