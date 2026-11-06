import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile } from "node:fs/promises";

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}

const keyIdOf = (publicKeyBase64) => createHash("sha256").update(Buffer.from(publicKeyBase64, "base64")).digest("hex").slice(0, 32);

/** The fingerprint a person supplied: either the 32-hex key id itself, or the path to a pack-signing.pub file. */
export async function resolveTrustedKeyId(trustedKey) {
  if (!trustedKey) return null;
  if (/^[0-9a-f]{32}$/i.test(trustedKey)) return trustedKey.toLowerCase();
  const pem = await readFile(trustedKey, "utf8");
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return keyIdOf(Buffer.from(der).toString("base64"));
}

/**
 * Checks the pack's Ed25519 signature over what it covers: the run, the manifest hash, the ledger as it ended and
 * the closing event. `signed: false` means the pack carries no signature (made before signing, or without a key).
 * `trusted` is null unless a trusted key id or public key file was supplied; then it says whether the signer is that key.
 */
export async function verifyPackSignature(pack, trustedKey) {
  const trustedId = await resolveTrustedKeyId(trustedKey);
  const signature = pack.signature;
  if (!signature) return { signed: false, valid: false, keyId: null, trusted: trustedId ? false : null };
  const closing = [...pack.ledger].reverse().find((event) => event.runId === pack.manifest?.runId && (event.type === "run.completed" || event.type === "run.failed"));
  const payload = { v: 1, runId: pack.manifest?.runId, runHash: pack.manifest?.runHash, ledger: pack.manifest?.ledger ?? null, closingEventHash: closing?.hash ?? null };
  let valid = false;
  try {
    if (signature.alg === "ed25519" && keyIdOf(signature.publicKey) === signature.keyId) {
      const publicKey = createPublicKey({ key: Buffer.from(signature.publicKey, "base64"), format: "der", type: "spki" });
      valid = verify(null, Buffer.from(JSON.stringify(stable(payload))), publicKey, Buffer.from(signature.value, "base64"));
    }
  } catch {
    valid = false;
  }
  return { signed: true, valid, keyId: signature.keyId ?? null, signedAt: signature.signedAt ?? null, trusted: trustedId ? signature.keyId === trustedId : null };
}
