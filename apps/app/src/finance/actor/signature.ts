function bytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function hex(value: ArrayBuffer): string {
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(keyBase64: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  const raw = bytes(keyBase64);
  if (raw.byteLength < 16) throw new Error("Approval signing key is too short.");
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signDecision(keyBase64: string, value: unknown): Promise<string> {
  const key = await hmacKey(keyBase64, "sign");
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(JSON.stringify(value))));
}

export async function verifyDecision(keyBase64: string, value: unknown, signature: string): Promise<boolean> {
  try {
    const key = await hmacKey(keyBase64, "verify");
    const signatureBytes = signature.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? [];
    if (signatureBytes.some((byte) => !Number.isFinite(byte))) return false;
    return await crypto.subtle.verify("HMAC", key, new Uint8Array(signatureBytes), new TextEncoder().encode(JSON.stringify(value)));
  } catch { return false; }
}
