import { shell } from "electron";
import { DEFAULT_AUTH_SERVICE_URL, cancelConnectorOAuth, oauthEnvironment, runConnectorOAuth, runHostedConnectorOAuth } from "./finance-oauth.mjs";
import { financeConnectorDelete, financeConnectorEnv, financeConnectorSave, financeConnectorValues } from "./finance-connectors.mjs";

/** Stop waiting for a sign-in page (the person closed it, or the provider showed an error and never came back). */
export function financeConnectorOAuthCancel(id) {
  return cancelConnectorOAuth(id);
}

function hasByoKeys(app) {
  return Boolean(app && ((typeof app.clientId === "string" && app.clientId.trim()) || (typeof app.clientSecret === "string" && app.clientSecret.trim())));
}

async function saveHostedConnector(id, result, existing) {
  if (id === "quickbooks") {
    const realmId = result.params.realmId;
    if (!realmId) throw new Error("QuickBooks did not return a realm ID.");
    existing.realmId = realmId;
  }
  if (id === "gusto" && result.tokens.raw?.company_id && !existing.companyId) {
    existing.companyId = String(result.tokens.raw.company_id);
  }
  const next = {
    ...existing,
    hosted: true,
    refreshToken: result.tokens.refreshToken || existing.refreshToken,
    ...(result.tokens.scope || result.config.scope ? { scope: result.tokens.scope || result.config.scope } : {}),
  };
  delete next.clientId;
  delete next.clientSecret;
  // Saving merges into the existing connector, so clear an old bring-your-own secret before storing the hosted login.
  await financeConnectorDelete(id);
  const saved = await financeConnectorSave(id, next);
  return { ok: true, connector: saved.connector };
}

// `app`: the client ID and secret typed on the Connectors page. With no app keys, Yoraito's own OAuth app is used
// through the stateless auth service; typed keys remain the bring-your-own-app fallback.
export async function financeConnectorOAuth(id, app) {
  const existing = await financeConnectorValues(id);
  if (!hasByoKeys(app)) {
    const result = await runHostedConnectorOAuth({
      id,
      authServiceUrl: process.env.YORAITO_AUTH_SERVICE_URL?.trim() || DEFAULT_AUTH_SERVICE_URL,
      environment: { ...process.env, ...(await financeConnectorEnv()) },
      openExternal: (url) => shell.openExternal(url),
    });
    return saveHostedConnector(id, result, existing);
  }
  const environment = oauthEnvironment(id, app, { ...process.env, ...(await financeConnectorEnv()) });
  const result = await runConnectorOAuth({ id, environment, openExternal: (url) => shell.openExternal(url) });
  if (id === "quickbooks") {
    const realmId = result.params.realmId;
    if (!realmId) throw new Error("QuickBooks did not return a realm ID.");
    existing.realmId = realmId;
  }
  const saved = await financeConnectorSave(id, {
    ...existing,
    hosted: false,
    clientId: result.config.clientId,
    clientSecret: result.config.clientSecret,
    refreshToken: result.tokens.refreshToken || existing.refreshToken,
    ...(result.tokens.scope || result.config.scope ? { scope: result.tokens.scope || result.config.scope } : {}),
  });
  return { ok: true, connector: saved.connector };
}
