import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { app, safeStorage } from "electron";
import { financeClientEnv } from "./finance-client-context.mjs";
import { CONNECTOR_IDS, REQUIRED, SECRETS, validate, envFor } from "./finance-connector-fields.mjs";
export { CONNECTOR_IDS };
function status(store) {
  return CONNECTOR_IDS.map((id) => {
    const saved = store[id] ?? {};
    return { id, configured: REQUIRED[id].every((key) => saved[key] !== undefined && saved[key] !== ""), values: Object.fromEntries(Object.entries(saved).filter(([key]) => !SECRETS[id].includes(key))), secrets: Object.fromEntries(SECRETS[id].map((key) => [key, Boolean(saved[key])])) };
  });
}
async function filePath(override) {
  if (override) return override;
  return (await financeClientEnv()).YORAITO_CONNECTOR_FILE;
}
let cached = null;

async function load(override) {
  if (cached) return cached;
  const file = await filePath(override);
  let encrypted;
  try { encrypted = await readFile(file); } catch (error) { if (error?.code === "ENOENT") { cached = {}; return cached; } throw error; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Operating-system secure storage is unavailable for connector credentials.");
  try {
    cached = JSON.parse(safeStorage.decryptString(encrypted));
  } catch {
    const quarantine = `${file}.unreadable-${Date.now()}`;
    await rename(file, quarantine).catch(() => undefined);
    throw new Error("The saved connector credentials could not be decrypted. They were moved aside; re-enter them.");
  }
  if (!cached || typeof cached !== "object" || Array.isArray(cached)) cached = {};
  return cached;
}

async function persist(value, override) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Operating-system secure storage is unavailable for connector credentials.");
  const file = await filePath(override);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600 });
  await rename(temporary, file);
  cached = value;
}

export async function financeConnectorList(override) {
  return status(await load(override));
}

export function clearFinanceConnectorCache() {
  cached = null;
}

export async function financeConnectorSave(id, config, override) {
  const store = await load(override);
  const provided = config && typeof config === "object" ? config : {};
  const merged = { ...(store[id] ?? {}) };
  for (const [key, value] of Object.entries(provided)) {
    if (typeof value === "string" && !value.trim()) continue;
    merged[key] = value;
  }
  const next = { ...store, [id]: validate(String(id), merged) };
  await persist(next, override);
  return { ok: true, connector: status(next).find((item) => item.id === id) };
}

export async function financeConnectorDelete(id, override) {
  const store = await load(override);
  const next = { ...store };
  delete next[id];
  await persist(next, override);
  return { ok: true };
}

export async function financeConnectorEnv(override) {
  return envFor(await load(override));
}

export async function financeConnectorValues(id, override) {
  return { ...((await load(override))[String(id)] ?? {}) };
}
