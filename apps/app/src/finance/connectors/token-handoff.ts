import type { Buffer as NodeBuffer } from "node:buffer";

/**
 * A provider that replaces its refresh token when it is used (QuickBooks does, about every 24 hours) has to have the
 * new one saved, or the next start signs in with a token that no longer works. The credentials live in the desktop's
 * secure storage, which the engine process cannot write. So the desktop gives the engine a file and a one-call key;
 * the engine writes the replaced token there, encrypted, and the desktop reads it back into secure storage when the
 * call ends. Nothing readable is left on disk. Without the two variables (chat, tests, the command line) this does nothing.
 *
 * File layout: 12-byte IV, 16-byte GCM tag, then the encrypted JSON `{ [connector]: { refreshToken } }`.
 */
export const HANDOFF_FILE_ENV = "YORAITO_TOKEN_HANDOFF_FILE";
export const HANDOFF_KEY_ENV = "YORAITO_TOKEN_HANDOFF_KEY";

export type RotatedTokens = Record<string, { refreshToken: string }>;

async function nodeCrypto() {
  return import("node:crypto");
}

async function nodeFs() {
  return import("node:fs");
}

async function nodePath() {
  return import("node:path");
}

async function keyFrom(hex: string): Promise<NodeBuffer> {
  const { Buffer } = await import("node:buffer");
  const key = Buffer.from(hex, "hex");
  if (key.length !== 32) throw new Error(`${HANDOFF_KEY_ENV} must be 32 bytes as 64 hex characters.`);
  return key;
}

export async function decryptHandoff(bytes: Uint8Array, keyHex: string): Promise<RotatedTokens> {
  const { Buffer } = await import("node:buffer");
  const { createDecipheriv } = await nodeCrypto();
  const buffer = Buffer.from(bytes);
  if (buffer.length < 28) throw new Error("The token hand-off file is too short to be valid.");
  const decipher = createDecipheriv("aes-256-gcm", await keyFrom(keyHex), buffer.subarray(0, 12));
  decipher.setAuthTag(buffer.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString("utf8");
  return JSON.parse(plain) as RotatedTokens;
}

export async function encryptHandoff(tokens: RotatedTokens, keyHex: string): Promise<NodeBuffer> {
  const { Buffer } = await import("node:buffer");
  const { createCipheriv, randomBytes } = await nodeCrypto();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await keyFrom(keyHex), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

/**
 * Hand the desktop a replaced refresh token. A failure to write it is an error, not a quiet loss: the provider has
 * already thrown the old token away, so losing this one means signing in again.
 */
export async function recordRotatedToken(
  connector: string,
  token: { refreshToken: string },
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const file = env[HANDOFF_FILE_ENV]?.trim();
  const keyHex = env[HANDOFF_KEY_ENV]?.trim();
  if (!file || !keyHex) return;
  try {
    const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = await nodeFs();
    const { dirname } = await nodePath();
    const current = existsSync(file) ? await decryptHandoff(readFileSync(file), keyHex) : {};
    current[connector] = { refreshToken: token.refreshToken };
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, await encryptHandoff(current, keyHex), { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    throw new Error(
      `${connector} issued a new sign-in token but it could not be saved (${error instanceof Error ? error.message : String(error)}). Reconnect ${connector} in Settings if the next call is refused.`,
    );
  }
}
