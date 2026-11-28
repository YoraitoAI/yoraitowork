// Copied unchanged from apps/desktop/electron/finance-oauth.mjs so the server can use it without Electron; keep the two the same.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PROVIDERS = {
  quickbooks: { authorizeUrl: "https://appcenter.intuit.com/connect/oauth2", tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", scope: "com.intuit.quickbooks.accounting", pkce: false, basic: true },
  gusto: { authorizeUrl: "https://api.gusto.com/oauth/authorize", tokenUrl: "https://api.gusto.com/oauth/token", scope: "", pkce: false, basic: false },
  google: { authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly", pkce: true, basic: false, extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" } },
  microsoft: { authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token", scope: "offline_access Mail.Read Files.Read", pkce: true, basic: false, extra: { response_mode: "query" } },
};

function prefix(id) {
  return id === "quickbooks" ? "QB" : id.toUpperCase();
}

export function oauthConfigFromEnv(id, environment = process.env) {
  const provider = PROVIDERS[id];
  if (!provider) throw new Error(`OAuth is not supported for ${id}.`);
  const clientId = environment[`YORAITO_${prefix(id)}_CLIENT_ID`]?.trim();
  const clientSecret = environment[`YORAITO_${prefix(id)}_CLIENT_SECRET`]?.trim();
  if (!clientId || !clientSecret) throw new Error(`${id} OAuth needs a client ID and client secret.`);
  const tenant = environment.YORAITO_MICROSOFT_TENANT_ID?.trim() || "common";
  return {
    id, clientId, clientSecret,
    authorizeUrl: environment[`YORAITO_${prefix(id)}_AUTHORIZE_URL`]?.trim() || (id === "microsoft" ? `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize` : provider.authorizeUrl),
    tokenUrl: environment[`YORAITO_${prefix(id)}_TOKEN_URL`]?.trim() || (id === "microsoft" ? `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token` : provider.tokenUrl),
    scope: environment[`YORAITO_${prefix(id)}_SCOPE`]?.trim() || provider.scope,
    pkce: provider.pkce, basic: provider.basic, extra: provider.extra ?? {},
  };
}

function base64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

export async function createPkce() {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: base64url(createHash("sha256").update(verifier).digest()) };
}

export function authorizationUrl(config, { redirectUri, state, challenge }) {
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  if (config.scope) url.searchParams.set("scope", config.scope);
  for (const [key, value] of Object.entries(config.extra)) url.searchParams.set(key, value);
  if (config.pkce && challenge) {
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

async function tokenRequest(config, body, fetchImpl) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (config.basic) headers.Authorization = `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`;
  else { body.set("client_id", config.clientId); body.set("client_secret", config.clientSecret); }
  if (config.scope && !body.has("scope")) body.set("scope", config.scope);
  const response = await fetchImpl(config.tokenUrl, { method: "POST", headers, body });
  const parsed = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`OAuth token exchange failed with HTTP ${response.status}.`);
  if (!parsed?.access_token) throw new Error("OAuth token response had no access token.");
  return { accessToken: parsed.access_token, refreshToken: parsed.refresh_token ?? "", expiresIn: parsed.expires_in ?? 3600, scope: parsed.scope, tokenType: parsed.token_type, raw: parsed };
}

export function exchangeAuthorizationCode(config, input, fetchImpl = fetch) {
  const body = new URLSearchParams({ grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri });
  if (config.pkce && input.verifier) body.set("code_verifier", input.verifier);
  return tokenRequest(config, body, fetchImpl);
}

export function refreshOAuthToken(config, refreshToken, fetchImpl = fetch) {
  return tokenRequest(config, new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }), fetchImpl);
}

export async function runConnectorOAuth({ id, environment = process.env, openExternal, fetchImpl = fetch, timeoutMs = 5 * 60_000 }) {
  const config = oauthConfigFromEnv(id, environment);
  const state = randomBytes(24).toString("base64url");
  const pkce = config.pkce ? await createPkce() : undefined;
  const callback = { resolve: null, reject: null };
  const result = new Promise((resolve, reject) => { callback.resolve = resolve; callback.reject = reject; });
  let settled = false;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") { response.writeHead(404); response.end("Not found"); return; }
    const fail = (message) => {
      if (settled) return;
      settled = true;
      response.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><title>Yoraito connection</title><h1>Connection failed</h1><p>${message.replace(/[<&]/g, "")}</p>`);
      clearTimeout(timer); server.close(); callback.reject(new Error(message));
    };
    if (url.searchParams.get("error")) return fail(url.searchParams.get("error_description") ?? url.searchParams.get("error"));
    if (url.searchParams.get("state") !== state) return fail("OAuth state did not match.");
    const code = url.searchParams.get("code");
    if (!code) return fail("OAuth callback had no authorization code.");
    const address = server.address();
    if (!address || typeof address === "string") return fail("OAuth callback server has no port.");
    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    try {
      const tokens = await exchangeAuthorizationCode(config, { code, redirectUri, verifier: pkce?.verifier }, fetchImpl);
      if (settled) return;
      settled = true;
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><title>Yoraito connection</title><h1>Connected</h1><p>You can close this window and return to YoraitoWork.</p>");
      clearTimeout(timer); server.close();
      callback.resolve({ config, tokens, params: Object.fromEntries(url.searchParams.entries()) });
    } catch (error) { fail("OAuth token exchange failed."); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen({ port: 0, host: "127.0.0.1" }, () => resolve()); });
  const address = server.address();
  if (!address || typeof address === "string") { settled = true; server.close(); throw new Error("OAuth callback server has no port."); }
  const timer = setTimeout(() => { if (settled) return; settled = true; server.close(); callback.reject(new Error("OAuth sign-in timed out.")); }, timeoutMs);
  try {
    await openExternal(authorizationUrl(config, { redirectUri: `http://127.0.0.1:${address.port}/callback`, state, challenge: pkce?.challenge }));
  } catch (error) {
    if (!settled) { settled = true; clearTimeout(timer); server.close(); callback.reject(error); }
  }
  return result;
}
