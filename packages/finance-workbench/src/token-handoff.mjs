// Copied unchanged from apps/desktop/electron/finance-token-handoff.mjs so the server can use it without Electron; keep the two the same.
import { createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";

// The engine writes a refresh token a provider has replaced into this file, encrypted with a key that exists only
// for one call (see src/finance/connectors/token-handoff.ts for the layout and the reason). The desktop then moves
// it into secure storage. Nothing readable is left on disk.
const FILE_ENV = "YORAITO_TOKEN_HANDOFF_FILE";
const KEY_ENV = "YORAITO_TOKEN_HANDOFF_KEY";

export function createTokenHandoff(dir) {
  const file = path.join(dir, `token-handoff-${randomUUID()}.enc`);
  const key = randomBytes(32);
  return {
    env: { [FILE_ENV]: file, [KEY_ENV]: key.toString("hex") },
    /** Returns `{ connector: { refreshToken } }`, or null when nothing was replaced. Always removes the file. */
    async collect() {
      let bytes;
      try {
        bytes = await readFile(file);
      } catch (error) {
        if (error?.code === "ENOENT") return null;
        throw error;
      }
      try {
        if (bytes.length < 28) throw new Error("The token hand-off file is too short to be valid.");
        const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
        decipher.setAuthTag(bytes.subarray(12, 28));
        const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
        return JSON.parse(plain);
      } finally {
        await rm(file, { force: true });
      }
    },
  };
}

/**
 * Save what the engine handed back. A connector that is no longer saved is skipped, never recreated from a token alone.
 * `save(id, { refreshToken })` merges into the stored connector; `values(id)` tells whether one exists.
 */
export async function applyTokenHandoff(collected, { save, values }) {
  const applied = [];
  for (const [id, token] of Object.entries(collected ?? {})) {
    if (!token || typeof token.refreshToken !== "string" || !token.refreshToken) continue;
    const existing = await values(id);
    if (!existing || Object.keys(existing).length === 0) continue;
    await save(id, { refreshToken: token.refreshToken });
    applied.push(id);
  }
  return applied;
}
