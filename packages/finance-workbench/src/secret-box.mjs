import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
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
  // Published with a hard link, which fails when the file is already there, so the first key written is the only
  // one: a rename would let a second caller replace it (on Windows it fails with EPERM instead), and whatever was
  // encrypted with the first key could no longer be read. A caller that loses reads the key that won.
  try {
    await link(temporary, file);
    return key;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    return parseKey(await readFile(file, "utf8"));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

/**
 * `{ encrypt(text): Promise<Buffer>, decrypt(bytes): Promise<string> }`.
 * `keyBase64` wins over `keyFile`; with neither, nothing can be stored.
 */
export function createKeyFileSecretBox({ keyFile, keyBase64 } = {}) {
  let key = null;
  let loading = null;
  // One load at a time: the first calls after a start often arrive together.
  const loadKey = async () => {
    if (key) return key;
    loading ??= (async () => {
      if (keyBase64 && String(keyBase64).trim()) return parseKey(keyBase64);
      if (keyFile) return loadOrCreateKeyFile(keyFile);
      throw new Error("No key is configured for stored credentials.");
    })();
    try {
      key = await loading;
      return key;
    } catch (error) {
      loading = null;
      throw error;
    }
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
