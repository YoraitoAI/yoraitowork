export const connectorIds = ["quickbooks", "gusto", "plaid", "avalara", "google", "microsoft", "tally"] as const;
export type ConnectorId = typeof connectorIds[number];

export type ConnectorField = {
  key: string;
  label: string;
  kind: "text" | "secret" | "url" | "select" | "boolean";
  required?: boolean;
  options?: string[];
  placeholder?: string;
};

export type ConnectorDefinition = {
  id: ConnectorId;
  label: string;
  description: string;
  fields: ConnectorField[];
};

export const connectorDefinitions: ConnectorDefinition[] = [
  {
    id: "quickbooks", label: "QuickBooks Online", description: "Read company data and post approved journals with read-back.",
    fields: [
      { key: "realmId", label: "Realm ID", kind: "text", required: true },
      { key: "clientId", label: "Client ID", kind: "text", required: true },
      { key: "clientSecret", label: "Client secret", kind: "secret", required: true },
      { key: "refreshToken", label: "Refresh token", kind: "secret", required: true },
      { key: "sandbox", label: "Sandbox", kind: "boolean" },
    ],
  },
  {
    id: "gusto", label: "Gusto", description: "Read employees, payrolls, and payroll detail.",
    fields: [
      { key: "companyId", label: "Company ID", kind: "text", required: true },
      { key: "clientId", label: "Client ID", kind: "text", required: true },
      { key: "clientSecret", label: "Client secret", kind: "secret", required: true },
      { key: "refreshToken", label: "Refresh token", kind: "secret", required: true },
      { key: "apiBaseUrl", label: "API base URL", kind: "url", placeholder: "https://api.gusto.com" },
      { key: "tokenUrl", label: "Token URL", kind: "url", placeholder: "https://api.gusto.com/oauth/token" },
    ],
  },
  {
    id: "plaid", label: "Bank feed (Plaid)", description: "Read linked bank accounts and transactions.",
    fields: [
      { key: "clientId", label: "Client ID", kind: "text", required: true },
      { key: "secret", label: "Secret", kind: "secret", required: true },
      { key: "accessToken", label: "Access token", kind: "secret", required: true },
      { key: "environment", label: "Environment", kind: "select", options: ["sandbox", "production"], required: true },
      { key: "apiBaseUrl", label: "API base URL", kind: "url", placeholder: "https://sandbox.plaid.com" },
    ],
  },
  {
    id: "avalara", label: "Avalara", description: "Calculate sales tax for a proposed invoice.",
    fields: [
      { key: "accountId", label: "Account ID", kind: "text", required: true },
      { key: "licenseKey", label: "License key", kind: "secret", required: true },
      { key: "companyCode", label: "Company code", kind: "text", required: true },
      { key: "environment", label: "Environment", kind: "select", options: ["sandbox", "production"], required: true },
      { key: "apiBaseUrl", label: "API base URL", kind: "url", placeholder: "https://sandbox-rest.avatax.com" },
    ],
  },
  {
    id: "tally", label: "Tally", description: "Read Tally masters, inventory and vouchers, and import approved optional vouchers: through yoraito-core's Tally connector, or offline from exported XML files.",
    fields: [
      { key: "mode", label: "Mode", kind: "select", options: ["http", "file"], required: true },
      { key: "url", label: "XML gateway URL", kind: "url", placeholder: "http://127.0.0.1:9000" },
      { key: "company", label: "Company", kind: "text", required: true },
      { key: "xmlDir", label: "Exported XML folder", kind: "text" },
      { key: "outboxDir", label: "Voucher outbox folder", kind: "text" },
      { key: "command", label: "Connector command (http mode)", kind: "text", placeholder: "yoraito-tally-mcp" },
    ],
  },
  {
    id: "google", label: "Google", description: "Read Gmail and Drive for the connected member.",
    fields: [
      { key: "clientId", label: "Client ID", kind: "text", required: true },
      { key: "clientSecret", label: "Client secret", kind: "secret", required: true },
      { key: "refreshToken", label: "Refresh token", kind: "secret", required: true },
      { key: "scope", label: "Scopes", kind: "text", placeholder: "gmail.readonly drive.readonly" },
    ],
  },
  {
    id: "microsoft", label: "Microsoft", description: "Read Outlook and OneDrive/SharePoint for the connected member.",
    fields: [
      { key: "tenantId", label: "Tenant ID", kind: "text", placeholder: "common" },
      { key: "clientId", label: "Client ID", kind: "text", required: true },
      { key: "clientSecret", label: "Client secret", kind: "secret", required: true },
      { key: "refreshToken", label: "Refresh token", kind: "secret", required: true },
      { key: "scope", label: "Scopes", kind: "text", placeholder: "offline_access Mail.Read Files.Read" },
    ],
  },
];

export type ConnectorStore = Partial<Record<ConnectorId, Record<string, string | boolean>>>;

const definitionById = new Map(connectorDefinitions.map((definition) => [definition.id, definition]));

export function connectorDefinition(id: string): ConnectorDefinition {
  const definition = definitionById.get(id as ConnectorId);
  if (!definition) throw new Error(`Unknown connector: ${id}`);
  return definition;
}

export function validateConnectorConfig(id: string, value: Record<string, unknown>): Record<string, string | boolean> {
  const definition = connectorDefinition(id);
  const result: Record<string, string | boolean> = {};
  for (const field of definition.fields) {
    const raw = value[field.key];
    if (field.kind === "boolean") {
      if (raw === true || raw === "true") result[field.key] = true;
      else if (raw === false || raw === "false" || raw === undefined || raw === "") result[field.key] = false;
      else throw new Error(`${field.label} must be true or false.`);
      continue;
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) {
      if (field.required) throw new Error(`${field.label} is required for ${definition.label}.`);
      continue;
    }
    if (field.kind === "url") {
      try { new URL(text); } catch { throw new Error(`${field.label} must be a URL.`); }
    }
    if (field.kind === "select" && field.options && !field.options.includes(text)) throw new Error(`${field.label} is not supported.`);
    result[field.key] = text;
  }
  return result;
}

export function connectorStatus(store: ConnectorStore) {
  return connectorDefinitions.map((definition) => {
    const saved = store[definition.id] ?? {};
    return {
      id: definition.id,
      label: definition.label,
      description: definition.description,
      fields: definition.fields,
      configured: definition.fields.filter((field) => field.required).every((field) => saved[field.key] !== undefined && saved[field.key] !== ""),
      values: Object.fromEntries(definition.fields.filter((field) => field.kind !== "secret" && saved[field.key] !== undefined).map((field) => [field.key, saved[field.key]])),
      secrets: Object.fromEntries(definition.fields.filter((field) => field.kind === "secret").map((field) => [field.key, saved[field.key] !== undefined && saved[field.key] !== ""])),
    };
  });
}

const envMap: Record<ConnectorId, Record<string, string>> = {
  quickbooks: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", realmId: "REALM_ID", sandbox: "SANDBOX" },
  gusto: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", companyId: "COMPANY_ID", apiBaseUrl: "API_BASE_URL", tokenUrl: "TOKEN_URL" },
  plaid: { clientId: "CLIENT_ID", secret: "SECRET", accessToken: "ACCESS_TOKEN", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  avalara: { accountId: "ACCOUNT_ID", licenseKey: "LICENSE_KEY", companyCode: "COMPANY_CODE", environment: "ENVIRONMENT", apiBaseUrl: "API_BASE_URL" },
  google: { clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
  microsoft: { tenantId: "TENANT_ID", clientId: "CLIENT_ID", clientSecret: "CLIENT_SECRET", refreshToken: "REFRESH_TOKEN", scope: "SCOPE" },
  tally: { mode: "MODE", url: "URL", company: "COMPANY", xmlDir: "XML_DIR", outboxDir: "OUTBOX_DIR", command: "MCP_COMMAND" },
};

export function connectorConfiguredFromEnv(id: ConnectorId, environment: Record<string, string | undefined> = process.env): boolean {
  const definition = connectorDefinition(id);
  const prefix = id === "quickbooks" ? "QB" : id.toUpperCase();
  return definition.fields
    .filter((field) => field.required)
    .every((field) => Boolean(environment[`YORAITO_${prefix}_${envMap[id][field.key] ?? field.key.toUpperCase()}`]?.trim()));
}

export function connectorEnv(store: ConnectorStore, base: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const id of connectorIds) {
    const saved = store[id];
    if (!saved) continue;
    for (const [field, suffix] of Object.entries(envMap[id])) {
      const value = saved[field];
      if (value === undefined || value === "" || typeof value === "boolean" && !value) continue;
      env[`YORAITO_${id === "quickbooks" ? "QB" : id.toUpperCase()}_${suffix}`] = String(value);
    }
  }
  return { ...base, ...env } as Record<string, string>;
}
