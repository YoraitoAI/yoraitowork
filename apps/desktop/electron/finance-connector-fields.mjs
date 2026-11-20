// Connector fields, the ones that are secrets, and the environment variables the finance server reads them from.
// No Electron imports, so tests can check it against the app's own definitions (apps/app/src/finance/connectors/credentials.ts):
// a field the form shows but this list drops is never saved or passed on, which is how Tally's connector command was lost.
export const CONNECTOR_IDS = ["quickbooks", "gusto", "plaid", "avalara", "google", "microsoft", "tally"];
export const REQUIRED = {
  quickbooks: ["realmId", "clientId", "clientSecret", "refreshToken"],
  gusto: ["companyId", "clientId", "clientSecret", "refreshToken"],
  plaid: ["clientId", "secret", "accessToken", "environment"],
  avalara: ["accountId", "licenseKey", "companyCode", "environment"],
  google: ["clientId", "clientSecret", "refreshToken"],
  microsoft: ["clientId", "clientSecret", "refreshToken"],
  tally: ["mode", "company"],
};
export const FIELDS = {
  quickbooks: ["realmId", "clientId", "clientSecret", "refreshToken", "sandbox"],
  gusto: ["companyId", "clientId", "clientSecret", "refreshToken", "apiBaseUrl", "tokenUrl"],
  plaid: ["clientId", "secret", "accessToken", "environment", "apiBaseUrl"],
  avalara: ["accountId", "licenseKey", "companyCode", "environment", "apiBaseUrl"],
  google: ["clientId", "clientSecret", "refreshToken", "scope"],
  microsoft: ["tenantId", "clientId", "clientSecret", "refreshToken", "scope"],
  tally: ["mode", "url", "company", "xmlDir", "outboxDir", "command"],
};
export const SECRETS = { quickbooks: ["clientSecret", "refreshToken"], gusto: ["clientSecret", "refreshToken"], plaid: ["secret", "accessToken"], avalara: ["licenseKey"], google: ["clientSecret", "refreshToken"], microsoft: ["clientSecret", "refreshToken"], tally: [] };
/** The engine reads QuickBooks under YORAITO_QB_*, as does the connect flow; every other connector uses its own name. */
export const envPrefix = (id) => (id === "quickbooks" ? "QB" : id.toUpperCase());
export const ENV = {
  quickbooks: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", realmId: "REALM_ID", sandbox: "SANDBOX" },
  gusto: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", companyId: "COMPANY_ID", apiBaseUrl: "API_BASE_URL", tokenUrl: "TOKEN_URL" },
  plaid: { clientId: "CLIENT_ID", secret: "SECRET", accessToken: "ACCESS_TOKEN", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  avalara: { accountId: "ACCOUNT_ID", licenseKey: "LICENSE_KEY", companyCode: "COMPANY_CODE", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  google: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
  microsoft: { tenantId: "TENANT_ID", clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
  tally: { mode: "MODE", url: "URL", company: "COMPANY", xmlDir: "XML_DIR", outboxDir: "OUTBOX_DIR", command: "MCP_COMMAND" },
};
export function validate(id, value) {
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
export function envFor(store) {
  const env = {};
  for (const id of CONNECTOR_IDS) for (const [key, suffix] of Object.entries(ENV[id])) {
    const value = store[id]?.[key];
    if (value === undefined || value === "" || value === false) continue;
    env[`YORAITO_${envPrefix(id)}_${suffix}`] = String(value);
  }
  return env;
}

