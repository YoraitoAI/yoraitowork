import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Connector credentials and the approval signing key are encrypted at rest. The desktop uses the operating system's
// secure storage for that (Electron safeStorage). A server has no logged-in user session to lean on, so the web
// version uses AES-256-GCM with a key the operator supplies (YORAITO_WEB_SECRET_KEY, 32 bytes in base64, e.g. from
// a secrets manager) or, failing that, a random key in a file readable only by the server's user.
//
// Layout of an encrypted value: 1 version byte (1), 12-byte IV, 16-byte tag, ciphertext.
const VERSION = 1;

function parseKey(value) {
  const key = Buffer.from(String(value).trim(), "base64");
  if (key.length !== 32) throw new Error("YORAITO_WEB_SECRET_KEY must be 32 bytes in base64.");
  return key;
}

async function loadOrCreateKeyFile(file) {
  try {
    return parseKey(await readFile(file, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const key = randomBytes(32);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, key.toString("base64"), { mode: 0o600 });
  await rename(temporary, file);
  return key;
}

/**
 * `{ encrypt(text): Promise<Buffer>, decrypt(bytes): Promise<string> }`.
 * `keyBase64` wins over `keyFile`; with neither, nothing can be stored.
 */
export function createKeyFileSecretBox({ keyFile, keyBase64 } = {}) {
  let key = null;
  const loadKey = async () => {
    if (key) return key;
    if (keyBase64 && String(keyBase64).trim()) key = parseKey(keyBase64);
    else if (keyFile) key = await loadOrCreateKeyFile(keyFile);
    else throw new Error("No key is configured for stored credentials.");
    return key;
  };
  return {
    async encrypt(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", await loadKey(), iv);
      const body = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
    },
    async decrypt(bytes) {
      const data = Buffer.from(bytes);
      if (data.length < 29 || data[0] !== VERSION) throw new Error("The stored value is not in a known format.");
      const decipher = createDecipheriv("aes-256-gcm", await loadKey(), data.subarray(1, 13));
      decipher.setAuthTag(data.subarray(13, 29));
      return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString("utf8");
    },
  };
}
