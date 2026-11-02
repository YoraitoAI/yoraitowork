import { shell } from "electron";
import { runConnectorOAuth } from "./finance-oauth.mjs";
import { financeConnectorEnv, financeConnectorSave, financeConnectorValues } from "./finance-connectors.mjs";

export async function financeConnectorOAuth(id) {
  const environment = { ...process.env, ...(await financeConnectorEnv()) };
  const result = await runConnectorOAuth({ id, environment, openExternal: (url) => shell.openExternal(url) });
  const existing = await financeConnectorValues(id);
  if (id === "quickbooks") {
    const realmId = result.params.realmId;
    if (!realmId) throw new Error("QuickBooks did not return a realm ID.");
    existing.realmId = realmId;
  }
  const saved = await financeConnectorSave(id, {
    ...existing,
    clientId: result.config.clientId,
    clientSecret: result.config.clientSecret,
    refreshToken: result.tokens.refreshToken || existing.refreshToken,
    ...(result.tokens.scope || result.config.scope ? { scope: result.tokens.scope || result.config.scope } : {}),
  });
  return { ok: true, connector: saved.connector };
}
