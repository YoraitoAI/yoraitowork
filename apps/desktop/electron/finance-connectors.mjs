import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { app, safeStorage } from "electron";
export const CONNECTOR_IDS = ["quickbooks", "gusto", "plaid", "avalara", "google", "microsoft"];
const REQUIRED = {
  quickbooks: ["realmId", "clientId", "clientSecret", "refreshToken"],
  gusto: ["companyId", "clientId", "clientSecret", "refreshToken"],
  plaid: ["clientId", "secret", "accessToken", "environment"],
  avalara: ["accountId", "licenseKey", "companyCode", "environment"],
  google: ["clientId", "clientSecret", "refreshToken"],
  microsoft: ["clientId", "clientSecret", "refreshToken"],
};
const FIELDS = {
  quickbooks: ["realmId", "clientId", "clientSecret", "refreshToken", "sandbox"],
  gusto: ["companyId", "clientId", "clientSecret", "refreshToken", "apiBaseUrl", "tokenUrl"],
  plaid: ["clientId", "secret", "accessToken", "environment", "apiBaseUrl"],
  avalara: ["accountId", "licenseKey", "companyCode", "environment", "apiBaseUrl"],
  google: ["clientId", "clientSecret", "refreshToken", "scope"],
  microsoft: ["tenantId", "clientId", "clientSecret", "refreshToken", "scope"],
};
const SECRETS = { quickbooks: ["clientSecret", "refreshToken"], gusto: ["clientSecret", "refreshToken"], plaid: ["secret", "accessToken"], avalara: ["licenseKey"], google: ["clientSecret", "refreshToken"], microsoft: ["clientSecret", "refreshToken"] };
const ENV = {
  quickbooks: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", realmId: "REALM_ID", sandbox: "SANDBOX" },
  gusto: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", companyId: "COMPANY_ID", apiBaseUrl: "API_BASE_URL", tokenUrl: "TOKEN_URL" },
  plaid: { clientId: "CLIENT_ID", secret: "SECRET", accessToken: "ACCESS_TOKEN", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  avalara: { accountId: "ACCOUNT_ID", licenseKey: "LICENSE_KEY", companyCode: "COMPANY_CODE", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  google: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
  microsoft: { tenantId: "TENANT_ID", clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
};
function validate(id, value) {
  if (!CONNECTOR_IDS.includes(id)) throw new Error(`Unknown connector: ${id}`);
  const result = {};
  for (const key of FIELDS[id]) {
    const raw = value[key];
    if (typeof raw === "boolean") result[key] = raw;
    else if (typeof raw === "string" && raw.trim()) result[key] = raw.trim();
  }
  for (const key of REQUIRED[id]) if (!result[key]) throw new Error(`Missing required connector field: ${key}`);
  return result;
}
function status(store) {
  return CONNECTOR_IDS.map((id) => {
    const saved = store[id] ?? {};
    return { id, configured: REQUIRED[id].every((key) => saved[key] !== undefined && saved[key] !== ""), values: Object.fromEntries(Object.entries(saved).filter(([key]) => !SECRETS[id].includes(key))), secrets: Object.fromEntries(SECRETS[id].map((key) => [key, Boolean(saved[key])])) };
  });
}
function envFor(store) {
  const env = {};
  for (const id of CONNECTOR_IDS) for (const [key, suffix] of Object.entries(ENV[id])) {
    const value = store[id]?.[key];
    if (value === undefined || value === "" || value === false) continue;
    env[`YORAITO_${id.toUpperCase()}_${suffix}`] = String(value);
  }
  return env;
}

const FILE = () => path.join(app.getPath("userData"), "finance", "connectors.enc");
let cached = null;

async function load() {
  if (cached) return cached;
  let encrypted;
  try { encrypted = await readFile(FILE()); } catch (error) { if (error?.code === "ENOENT") { cached = {}; return cached; } throw error; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Operating-system secure storage is unavailable for connector credentials.");
  try {
    cached = JSON.parse(safeStorage.decryptString(encrypted));
  } catch {
    const quarantine = `${FILE()}.unreadable-${Date.now()}`;
    await rename(FILE(), quarantine).catch(() => undefined);
    throw new Error("The saved connector credentials could not be decrypted. They were moved aside; re-enter them.");
  }
  if (!cached || typeof cached !== "object" || Array.isArray(cached)) cached = {};
  return cached;
}

async function persist(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Operating-system secure storage is unavailable for connector credentials.");
  const file = FILE();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600 });
  await rename(temporary, file);
  cached = value;
}

export async function financeConnectorList() {
  return status(await load());
}

export async function financeConnectorSave(id, config) {
  const store = await load();
  const provided = config && typeof config === "object" ? config : {};
  const merged = { ...(store[id] ?? {}) };
  for (const [key, value] of Object.entries(provided)) {
    if (typeof value === "string" && !value.trim()) continue;
    merged[key] = value;
  }
  const next = { ...store, [id]: validate(String(id), merged) };
  await persist(next);
  return { ok: true, connector: status(next).find((item) => item.id === id) };
}

export async function financeConnectorDelete(id) {
  const store = await load();
  const next = { ...store };
  delete next[id];
  await persist(next);
  return { ok: true };
}

export async function financeConnectorEnv() {
  return envFor(await load());
}

export async function financeConnectorValues(id) {
  return { ...((await load())[String(id)] ?? {}) };
}
