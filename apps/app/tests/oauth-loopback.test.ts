import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
// @ts-expect-error — shared desktop ESM implementation.
import { cancelConnectorOAuth, oauthConfigFromEnv, ownAppRedirectUri, runConnectorOAuth } from "../../desktop/electron/finance-oauth.mjs";

import { connectorSetup } from "../src/finance/connectors/setup-steps";

const qbEnv = (provider: string) => ({ YORAITO_QB_CLIENT_ID: "id", YORAITO_QB_CLIENT_SECRET: "secret", YORAITO_QB_AUTHORIZE_URL: `${provider}/authorize`, YORAITO_QB_TOKEN_URL: `${provider}/token` });
const settle = (promise: Promise<unknown>) => promise.then(() => "resolved", (error: Error) => error.message);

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

  test("returns to the same address every time, the one the Connectors page says to register", async () => {
    const provider = await fakeProvider();
    const seen: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      await runConnectorOAuth({
        id: "quickbooks",
        environment: qbEnv(provider),
        openExternal: async (url: string) => {
          const authorize = new URL(url);
          const redirect = authorize.searchParams.get("redirect_uri")!;
          seen.push(redirect);
          await fetch(`${redirect}?code=c&state=${authorize.searchParams.get("state")}&realmId=1`);
        },
      });
    }
    expect(seen).toEqual(["http://localhost:8766/callback", "http://localhost:8766/callback"]);
    for (const id of ["quickbooks", "gusto"] as const) expect(connectorSetup[id].ownAppRedirectUri).toBe(ownAppRedirectUri(id));
    for (const id of ["google", "microsoft"] as const) expect(ownAppRedirectUri(id)).toBeNull();
  });

  test("a second attempt replaces one whose page never came back", async () => {
    const provider = await fakeProvider();
    let opened: () => void = () => undefined;
    const open = new Promise<void>((resolve) => { opened = resolve; });
    const first = settle(runConnectorOAuth({ id: "quickbooks", environment: qbEnv(provider), openExternal: async () => opened() }));
    await open;
    const second = await runConnectorOAuth({
      id: "quickbooks",
      environment: qbEnv(provider),
      openExternal: async (url: string) => {
        const authorize = new URL(url);
        await fetch(`${authorize.searchParams.get("redirect_uri")}?code=c&state=${authorize.searchParams.get("state")}&realmId=2`);
      },
    });
    expect(second.params.realmId).toBe("2");
    expect(await first).toBe("Sign-in cancelled.");
  });

  test("cancelling ends the wait at once and frees the address", async () => {
    const provider = await fakeProvider();
    let opened: () => void = () => undefined;
    const open = new Promise<void>((resolve) => { opened = resolve; });
    const waiting = settle(runConnectorOAuth({ id: "quickbooks", environment: qbEnv(provider), openExternal: async () => opened() }));
    await open;
    expect(cancelConnectorOAuth("quickbooks")).toEqual({ ok: true, cancelled: true });
    expect(await waiting).toBe("Sign-in cancelled.");
    expect(cancelConnectorOAuth("quickbooks")).toEqual({ ok: true, cancelled: false });
    await expect(fetch("http://127.0.0.1:8766/callback")).rejects.toThrow();
  });

  test("says so when another program holds the return port", async () => {
    const provider = await fakeProvider();
    const holder = createServer(() => undefined);
    await new Promise<void>((resolve) => holder.listen(8766, "127.0.0.1", resolve));
    servers.push({ close: () => new Promise((resolve) => holder.close(() => resolve())) });
    let openedPage = false;
    await expect(runConnectorOAuth({ id: "quickbooks", environment: qbEnv(provider), openExternal: async () => { openedPage = true; } })).rejects.toThrow("Port 8766");
    expect(openedPage).toBe(false);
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
