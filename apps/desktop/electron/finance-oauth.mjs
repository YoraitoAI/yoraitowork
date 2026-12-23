import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PROVIDERS = {
  quickbooks: { authorizeUrl: "https://appcenter.intuit.com/connect/oauth2", tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", scope: "com.intuit.quickbooks.accounting", pkce: false, basic: true },
  gusto: { authorizeUrl: "https://api.gusto.com/oauth/authorize", tokenUrl: "https://api.gusto.com/oauth/token", scope: "read:employees read:payroll read:time_off read:employers", pkce: false, basic: false },
  google: { authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly", pkce: true, basic: false, extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" } },
  microsoft: { authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token", scope: "offline_access Mail.Read Files.Read", pkce: true, basic: false, extra: { response_mode: "query" } },
};

export const DEFAULT_AUTH_SERVICE_URL = "https://auth.yoraito.ai";

const LABELS = { quickbooks: "QuickBooks", gusto: "Gusto", google: "Google", microsoft: "Microsoft" };

/** How long the app waits for the browser to come back. A first sign-in can take a while: a password reset, a code
 * sent by text or email, picking the company. Once the wait ends the browser has nowhere to return to. */
export const SIGN_IN_TIMEOUT_MS = 15 * 60_000;

/** Providers that compare the return address character by character with the one registered on the app, port included.
 * A random port can never be registered, so a sign-in with the firm's own app keys uses a set one. */
const FIXED_RETURN_PORTS = { quickbooks: 8766, gusto: 8767 };

/** The return address to register on the firm's own app, or null when the provider accepts any local port. */
export function ownAppRedirectUri(id) {
  const port = FIXED_RETURN_PORTS[id];
  return port ? `http://localhost:${port}/callback` : null;
}

// One sign-in at a time for each provider: starting again, or cancelling, ends the one that is waiting.
const waitingSignIns = new Map();

export function cancelConnectorOAuth(id) {
  const cancel = waitingSignIns.get(id);
  if (!cancel) return { ok: true, cancelled: false };
  cancel();
  return { ok: true, cancelled: true };
}

function signInPage(title, message) {
  const safe = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(title)} - YoraitoWork</title>`
    + "<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:18vh auto 0;padding:0 1.5rem}h1{font-size:1.5rem;margin:0 0 .5rem}</style>"
    + `</head><body><h1>${safe(title)}</h1><p>${safe(message)}</p></body></html>`;
}

function hostedFailure(id, code) {
  const label = LABELS[id] ?? id;
  if (code === "access_denied") return "The sign-in was cancelled or access was not allowed.";
  if (code === "missing_code") return `${label} did not say which company to connect. Start the sign-in again and pick a company.`;
  return `${label} accepted the sign-in but would not complete the connection (${String(code).replace(/[^\w.-]/g, "").slice(0, 64)}). Start the sign-in again.`;
}

async function listen(server, port) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ port, host: "127.0.0.1" }, () => { server.off("error", reject); resolve(); });
      });
      return server.address().port;
    } catch (error) {
      if (error?.code !== "EADDRINUSE") throw error;
      // A sign-in that was just replaced can take a moment to let go of the port.
      if (attempt >= 5) throw new Error(`Port ${port} on this computer is used by another program, so the sign-in has nowhere to return to. Close that program and try again.`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Wait on a loopback address for the browser to return. `handle` reads the reply and returns the result, or throws an
 * Error whose message is shown both in the browser and in the app. */
async function waitForReturn({ id, port, paths, timeoutMs, handle }) {
  waitingSignIns.get(id)?.();
  const label = LABELS[id] ?? id;
  let finish = () => undefined;
  let settled = false;
  let answering = false;
  const result = new Promise((resolve, reject) => {
    finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (waitingSignIns.get(id) === cancel) waitingSignIns.delete(id);
      server.close();
      if (error) reject(error); else resolve(value);
    };
  });
  // The caller awaits this only after the sign-in page is open; an early failure must not count as unhandled.
  result.catch(() => undefined);
  const cancel = () => finish(new Error("Sign-in cancelled."));
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (!paths.includes(url.pathname)) { response.writeHead(404); response.end("Not found"); return; }
    // The code works once, so a reloaded page must not send it again.
    if (answering || settled) { response.writeHead(409); response.end("This sign-in has already been answered."); return; }
    answering = true;
    const reply = (status, title, message) => {
      response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
      response.end(signInPage(title, message));
    };
    try {
      const value = await handle(url);
      reply(200, `${label} is connected`, "You can close this tab and return to YoraitoWork.");
      finish(null, value);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The sign-in reply could not be read.";
      reply(400, `${label} was not connected`, `${message} Return to YoraitoWork to try again.`);
      finish(new Error(message));
    }
  });
  const timer = setTimeout(() => finish(new Error("The sign-in timed out. Choose Connect with browser to start again.")), timeoutMs);
  waitingSignIns.set(id, cancel);
  let actualPort;
  try { actualPort = await listen(server, port); } catch (error) { finish(error); throw error; }
  return { port: actualPort, result, finish };
}

function prefix(id) {
  return id === "quickbooks" ? "QB" : id.toUpperCase();
}

/** The environment for a sign-in, with the app's client ID and secret typed on the Connectors page put in. Without
 * them the saved connector values and the process environment are used, as before. */
export function oauthEnvironment(id, app, environment = process.env) {
  const next = { ...environment };
  const clientId = typeof app?.clientId === "string" ? app.clientId.trim() : "";
  const clientSecret = typeof app?.clientSecret === "string" ? app.clientSecret.trim() : "";
  if (clientId) next[`YORAITO_${prefix(id)}_CLIENT_ID`] = clientId;
  if (clientSecret) next[`YORAITO_${prefix(id)}_CLIENT_SECRET`] = clientSecret;
  return next;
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

/** Generate the ephemeral P-256 key pair for a hosted sign-in handoff. */
export function handoffKeypair() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { privateKey: ecdh, publicKey: base64url(ecdh.getPublicKey(null, "uncompressed")) };
}

export function makeHandoffState(nonce, port, publicKey) {
  return `v1.${nonce}.${port}.${publicKey}`;
}

/** Open a token payload sealed by the Yoraito auth service (the same "s1" format as yoraito-core). */
export function openSealed(blob, privateKey, aad) {
  const parts = String(blob || "").split(".");
  if (parts.length !== 4 || parts[0] !== "s1") throw new Error("Malformed sealed payload.");
  const ephemeral = Buffer.from(parts[1], "base64url");
  const nonce = Buffer.from(parts[2], "base64url");
  const ciphertext = Buffer.from(parts[3], "base64url");
  if (ciphertext.length < 16) throw new Error("Malformed sealed payload.");
  const shared = privateKey.computeSecret(ephemeral);
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.alloc(0), Buffer.from("yoraito-token-handoff-v1"), 32));
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8"));
}

async function authServiceConfig(authServiceUrl, fetchImpl) {
  const base = String(authServiceUrl || DEFAULT_AUTH_SERVICE_URL).trim().replace(/\/$/, "");
  const response = await fetchImpl(`${base}/config`, { headers: { Accept: "application/json" } }).catch(() => null);
  const body = await response?.json().catch(() => null);
  if (!response?.ok || !body || typeof body !== "object") throw new Error("The Yoraito sign-in service is not reachable. Check the internet connection and try again.");
  return { base, providers: body.providers && typeof body.providers === "object" ? body.providers : {} };
}

/** Sign in with Yoraito's own OAuth app through the stateless auth service.
 *
 * The service holds the client secret, exchanges the code and seals the token response to a fresh
 * P-256 key that only this process holds. Tokens travel encrypted through the loopback redirect. */
export async function runHostedConnectorOAuth({ id, authServiceUrl = process.env.YORAITO_AUTH_SERVICE_URL || DEFAULT_AUTH_SERVICE_URL, environment = process.env, openExternal, fetchImpl = fetch, timeoutMs = SIGN_IN_TIMEOUT_MS }) {
  const provider = PROVIDERS[id];
  if (!provider) throw new Error(`OAuth is not supported for ${id}.`);
  if (typeof openExternal !== "function") throw new Error("Opening the sign-in page is not available here.");
  const { base, providers } = await authServiceConfig(authServiceUrl, fetchImpl);
  const entry = providers[id];
  if (!entry?.client_id) throw new Error(`Yoraito's ${id} app is not configured on the sign-in service.`);
  const tenant = id === "microsoft" ? (entry.tenant || environment.YORAITO_MICROSOFT_TENANT_ID?.trim() || "common") : "common";
  const redirectUri = id === "quickbooks" ? `${base}/qbo/callback` : `${base}/oauth/callback/${id}`;
  const config = {
    id,
    clientId: entry.client_id,
    clientSecret: "",
    hosted: true,
    authServiceUrl: base,
    authorizeUrl: environment[`YORAITO_${prefix(id)}_AUTHORIZE_URL`]?.trim() || (id === "microsoft" ? `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize` : provider.authorizeUrl),
    tokenUrl: "",
    scope: environment[`YORAITO_${prefix(id)}_SCOPE`]?.trim() || provider.scope,
    pkce: false,
    basic: false,
    extra: provider.extra ?? {},
  };
  const nonce = base64url(randomBytes(24)).replace(/\./g, "_");
  const { privateKey, publicKey } = handoffKeypair();
  let state = "";
  const waiting = await waitForReturn({
    id,
    port: 0,
    paths: ["/oauth/hosted", "/oauth/qbo/hosted"],
    timeoutMs,
    handle: async (url) => {
      if (url.searchParams.get("state") !== state) throw new Error("OAuth state did not match.");
      const error = url.searchParams.get("error");
      if (error) throw new Error(hostedFailure(id, error));
      const sealed = url.searchParams.get("sealed");
      if (!sealed) throw new Error("The sign-in reply was incomplete.");
      let payload;
      try { payload = openSealed(sealed, privateKey, nonce); } catch { throw new Error("The sign-in reply could not be read."); }
      if (id === "quickbooks" && !payload.realmId) throw new Error(hostedFailure(id, "missing_code"));
      return {
        config,
        tokens: {
          accessToken: payload.access_token,
          refreshToken: payload.refresh_token ?? "",
          expiresIn: payload.expires_in ?? 3600,
          scope: payload.scope,
          tokenType: payload.token_type,
          raw: payload,
        },
        params: id === "quickbooks" ? { realmId: String(payload.realmId ?? "") } : {},
      };
    },
  });
  state = makeHandoffState(nonce, waiting.port, publicKey);
  try {
    await openExternal(authorizationUrl(config, { redirectUri, state }));
  } catch (error) { waiting.finish(error); }
  return waiting.result;
}

export async function runConnectorOAuth({ id, environment = process.env, openExternal, fetchImpl = fetch, timeoutMs = SIGN_IN_TIMEOUT_MS }) {
  const config = oauthConfigFromEnv(id, environment);
  const state = randomBytes(24).toString("base64url");
  const pkce = config.pkce ? await createPkce() : undefined;
  let redirectUri = "";
  const waiting = await waitForReturn({
    id,
    port: FIXED_RETURN_PORTS[id] ?? 0,
    paths: ["/callback"],
    timeoutMs,
    handle: async (url) => {
      const error = url.searchParams.get("error");
      if (error) throw new Error(url.searchParams.get("error_description") ?? (error === "access_denied" ? hostedFailure(id, error) : error));
      if (url.searchParams.get("state") !== state) throw new Error("OAuth state did not match.");
      const code = url.searchParams.get("code");
      if (!code) throw new Error("OAuth callback had no authorization code.");
      const tokens = await exchangeAuthorizationCode(config, { code, redirectUri, verifier: pkce?.verifier }, fetchImpl);
      return { config, tokens, params: Object.fromEntries(url.searchParams.entries()) };
    },
  });
  redirectUri = ownAppRedirectUri(id) ?? `http://127.0.0.1:${waiting.port}/callback`;
  try {
    await openExternal(authorizationUrl(config, { redirectUri, state, challenge: pkce?.challenge }));
  } catch (error) { waiting.finish(error); }
  return waiting.result;
}
