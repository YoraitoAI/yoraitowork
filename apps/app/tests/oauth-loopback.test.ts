import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
// @ts-expect-error — shared desktop ESM implementation.
import { oauthConfigFromEnv, runConnectorOAuth } from "../../desktop/electron/finance-oauth.mjs";

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); });

async function fakeProvider() {
  const server = createServer(async (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ access_token: "access", refresh_token: "refresh-new", expires_in: 3600 }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push({ close: () => new Promise((resolve) => server.close(() => resolve())) });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("OAuth loopback callback", () => {
  test("validates state, exchanges the code, and returns provider parameters", async () => {
    const provider = await fakeProvider();
    const result = await runConnectorOAuth({
      id: "quickbooks",
      environment: { YORAITO_QB_CLIENT_ID: "id", YORAITO_QB_CLIENT_SECRET: "secret", YORAITO_QB_AUTHORIZE_URL: `${provider}/authorize`, YORAITO_QB_TOKEN_URL: `${provider}/token` },
      openExternal: async (url: string) => {
        const authorize = new URL(url);
        const redirect = authorize.searchParams.get("redirect_uri")!;
        const state = authorize.searchParams.get("state")!;
        await fetch(`${redirect}?code=code-1&state=${state}&realmId=realm-9`);
      },
    });
    expect(result.tokens.refreshToken).toBe("refresh-new");
    expect(result.params.realmId).toBe("realm-9");
  });

  test("rejects a mismatched state", async () => {
    const provider = await fakeProvider();
    await expect(runConnectorOAuth({
      id: "google",
      environment: { YORAITO_GOOGLE_CLIENT_ID: "id", YORAITO_GOOGLE_CLIENT_SECRET: "secret", YORAITO_GOOGLE_AUTHORIZE_URL: `${provider}/authorize`, YORAITO_GOOGLE_TOKEN_URL: `${provider}/token` },
      openExternal: async (url: string) => {
        const redirect = new URL(url).searchParams.get("redirect_uri")!;
        void fetch(`${redirect}?code=code-1&state=wrong`).catch(() => undefined);
      },
    })).rejects.toThrow("state");
  });
});
