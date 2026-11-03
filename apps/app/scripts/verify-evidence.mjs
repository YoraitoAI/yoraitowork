import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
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
    const lineage = JSON.parse(await readZipTextEntry(bytes, map, "lineage.json") ?? "[]");
    const ledger = (await readZipTextEntry(bytes, map, "ledger.jsonl") ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const verification = JSON.parse(await readZipTextEntry(bytes, map, "verification.json") ?? "null");
    return { manifest, lineage, ledger, verification };
  }
  const pack = JSON.parse(new TextDecoder().decode(bytes));
  return { manifest: pack.run, lineage: pack.lineage ?? pack.run?.dataEvidence ?? [], ledger: pack.ledger ?? [], verification: pack.verification };
}

export async function verifyEvidenceFile(path) {
  const pack = await readPack(path);
  const chain = verifyLedger(pack.ledger);
  const { runHash, ...manifestBody } = pack.manifest ?? {};
  const manifestHashOk = typeof runHash === "string" && sha256(manifestBody) === runHash;
  return {
    ok: Boolean(pack.manifest?.runId) && Boolean(pack.verification?.ok) && chain.ok && manifestHashOk,
    runId: pack.manifest?.runId ?? null,
    recordedVerification: pack.verification?.ok ?? null,
    manifestHashOk,
    lineageEntries: Array.isArray(pack.lineage) ? pack.lineage.length : 0,
    chain,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: verify-evidence <evidence.json|evidence.zip>");
    process.exit(2);
  }
  try {
    const result = await verifyEvidenceFile(path);
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  }
}
