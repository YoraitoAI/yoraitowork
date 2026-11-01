import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { listZipEntries, readZipTextEntry, zipEntryMap } from "@openwork/workbook";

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
    if (sha256({ seq: event.seq, at: event.at, runId: event.runId, type: event.type, data: event.data, prevHash: event.prevHash }) !== event.hash) {
      return { ok: false, error: `event ${event.seq}: hash mismatch` };
    }
    previous = event.hash;
  }
  return { ok: true, events: events.length, head: previous };
}

async function readPack(path) {
  const bytes = new Uint8Array(await readFile(path));
  if (path.toLowerCase().endsWith(".zip")) {
    const entries = listZipEntries(bytes);
    const map = zipEntryMap(entries);
    const manifest = JSON.parse(await readZipTextEntry(bytes, map, "manifest.json") ?? "null");
    const ledger = (await readZipTextEntry(bytes, map, "ledger.jsonl") ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const verification = JSON.parse(await readZipTextEntry(bytes, map, "verification.json") ?? "null");
    return { manifest, ledger, verification };
  }
  const pack = JSON.parse(new TextDecoder().decode(bytes));
  return { manifest: pack.run, ledger: pack.ledger ?? [], verification: pack.verification };
}

const path = process.argv[2];
if (!path) {
  console.error("usage: verify-evidence <evidence.json|evidence.zip>");
  process.exit(2);
}
try {
  const pack = await readPack(path);
  const chain = verifyLedger(pack.ledger);
  const ok = Boolean(pack.manifest?.runId) && Boolean(pack.verification?.ok) && chain.ok;
  console.log(JSON.stringify({ ok, runId: pack.manifest?.runId ?? null, recordedVerification: pack.verification?.ok ?? null, chain }, null, 2));
  if (!ok) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exitCode = 1;
}
