import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
// @ts-expect-error — shared desktop ESM implementation.
import { authorizationUrl, createPkce, exchangeAuthorizationCode, oauthConfigFromEnv, refreshOAuthToken } from "../../desktop/electron/finance-oauth.mjs";

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); });

async function fakeOAuth() {
  const state = { tokenBodies: [] as string[], tokenAuth: "" };
  const server = createServer(async (request, response) => {
    let body = ""; for await (const chunk of request) body += chunk;
    state.tokenBodies.push(body); state.tokenAuth = String(request.headers.authorization ?? "");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ access_token: "access", refresh_token: "rotated", expires_in: 3600, scope: "scope-a" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push({ close: () => new Promise((resolve) => server.close(() => resolve())) });
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, state };
}

describe("OAuth authorization code flow", () => {
  test("builds an authorize URL with state and PKCE and exchanges the code", async () => {
    const fake = await fakeOAuth();
    const config = oauthConfigFromEnv("google", {
      YORAITO_GOOGLE_CLIENT_ID: "gid", YORAITO_GOOGLE_CLIENT_SECRET: "gsecret",
      YORAITO_GOOGLE_AUTHORIZE_URL: `${fake.url}/authorize`, YORAITO_GOOGLE_TOKEN_URL: `${fake.url}/token`,
      YORAITO_GOOGLE_SCOPE: "scope-a",
    });
    const pkce = await createPkce();
    const url = new URL(authorizationUrl(config, { redirectUri: "http://127.0.0.1:4444/callback", state: "state-1", challenge: pkce.challenge }));
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
    const result = await exchangeAuthorizationCode(config, { code: "code-1", redirectUri: "http://127.0.0.1:4444/callback", verifier: pkce.verifier }, (input: any, init: any) => fetch(input, init));
    expect(result).toMatchObject({ accessToken: "access", refreshToken: "rotated", expiresIn: 3600, scope: "scope-a" });
    expect(fake.state.tokenBodies[0]).toContain("code_verifier=");
    expect(fake.state.tokenBodies[0]).toContain("grant_type=authorization_code");
  });

  test("QuickBooks uses basic auth and no PKCE", async () => {
    const fake = await fakeOAuth();
    const config = oauthConfigFromEnv("quickbooks", {
      YORAITO_QB_CLIENT_ID: "qid", YORAITO_QB_CLIENT_SECRET: "qsecret",
      YORAITO_QB_AUTHORIZE_URL: `${fake.url}/authorize`, YORAITO_QB_TOKEN_URL: `${fake.url}/token`,
    });
    expect(authorizationUrl(config, { redirectUri: "http://127.0.0.1/cb", state: "s" })).not.toContain("code_challenge");
    await exchangeAuthorizationCode(config, { code: "c", redirectUri: "http://127.0.0.1/cb" }, (input: any, init: any) => fetch(input, init));
    expect(fake.state.tokenAuth).toBe(`Basic ${btoa("qid:qsecret")}`);
  });

  test("refreshes a token and returns the rotated refresh token", async () => {
    const fake = await fakeOAuth();
    const config = oauthConfigFromEnv("microsoft", {
      YORAITO_MICROSOFT_CLIENT_ID: "mid", YORAITO_MICROSOFT_CLIENT_SECRET: "msecret",
      YORAITO_MICROSOFT_AUTHORIZE_URL: `${fake.url}/authorize`, YORAITO_MICROSOFT_TOKEN_URL: `${fake.url}/token`,
    });
    const result = await refreshOAuthToken(config, "old-refresh", (input: any, init: any) => fetch(input, init));
    expect(result.refreshToken).toBe("rotated");
    expect(fake.state.tokenBodies[0]).toContain("grant_type=refresh_token");
  });
});
