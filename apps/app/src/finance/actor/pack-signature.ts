import type { KeyObject } from "node:crypto";

/**
 * Evidence packs are signed so an auditor can tell a pack from tampering by someone who rewrote the manifest AND
 * the whole ledger chain. The hash chain alone cannot: anyone can recompute it. A signature needs a private key
 * the forger does not have.
 *
 * Each install makes its own Ed25519 key pair on first export. The private key never leaves the finance folder
 * (mode 0600); the public key travels inside every pack. An auditor who is handed the key's fingerprint through
 * another channel (an engagement letter, a previous pack, a phone call) checks the pack against it. A pack signed
 * by a different key still verifies as a signature but is reported as not trusted.
 */
export type PackSignature = {
  alg: "ed25519";
  /** First 32 hex characters of the SHA-256 of the public key. Share this fingerprint to establish trust. */
  keyId: string;
  /** The public key, base64 of its SPKI DER encoding. */
  publicKey: string;
  signedAt: string;
  /** base64 Ed25519 signature over the canonical JSON of the signed payload. */
  value: string;
};

/** What a signature covers: the run, the manifest hash, the ledger as it stood at the end, and the closing event. */
export type PackSignedPayload = {
  v: 1;
  runId: string;
  runHash: string;
  ledger: { events: number; head: string } | null;
  closingEventHash: string | null;
};

const PRIVATE_FILE = "pack-signing.key";
const PUBLIC_FILE = "pack-signing.pub";

const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]))
  : value;

/** Canonical JSON: keys sorted at every level. The offline verifier uses the identical function. */
export const canonicalJson = (value: unknown): string => JSON.stringify(stable(value));

export async function keyIdOf(publicKeyBase64: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(Buffer.from(publicKeyBase64, "base64")).digest("hex").slice(0, 32);
}

export async function loadOrCreatePackKey(dir: string): Promise<{ privateKey: KeyObject; publicKey: string; keyId: string }> {
  const { createPrivateKey, createPublicKey, generateKeyPairSync } = await import("node:crypto");
  const { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const privatePath = join(dir, PRIVATE_FILE);
  if (!existsSync(privatePath)) {
    mkdirSync(dir, { recursive: true });
    const pair = generateKeyPairSync("ed25519");
    writeFileSync(privatePath, pair.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(join(dir, PUBLIC_FILE), pair.publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
    try { chmodSync(privatePath, 0o600); } catch { /* not supported on every filesystem */ }
  }
  const privateKey = createPrivateKey(readFileSync(privatePath));
  const publicKey = createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64");
  return { privateKey, publicKey, keyId: await keyIdOf(publicKey) };
}

export async function signPackPayload(dir: string, payload: PackSignedPayload, now: () => Date = () => new Date()): Promise<PackSignature> {
  const { sign } = await import("node:crypto");
  const key = await loadOrCreatePackKey(dir);
  const value = sign(null, Buffer.from(canonicalJson(payload)), key.privateKey).toString("base64");
  return { alg: "ed25519", keyId: key.keyId, publicKey: key.publicKey, signedAt: now().toISOString(), value };
}

export async function verifyPackSignature(signature: PackSignature, payload: PackSignedPayload): Promise<boolean> {
  try {
    const { createPublicKey, verify } = await import("node:crypto");
    if (signature.alg !== "ed25519" || (await keyIdOf(signature.publicKey)) !== signature.keyId) return false;
    const publicKey = createPublicKey({ key: Buffer.from(signature.publicKey, "base64"), format: "der", type: "spki" });
    return verify(null, Buffer.from(canonicalJson(payload)), publicKey, Buffer.from(signature.value, "base64"));
  } catch {
    return false;
  }
}
