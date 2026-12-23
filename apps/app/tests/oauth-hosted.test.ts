import { afterEach, describe, expect, test } from "bun:test";
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
// @ts-expect-error — shared desktop ESM implementation.
import { SIGN_IN_TIMEOUT_MS, openSealed, runHostedConnectorOAuth } from "../../desktop/electron/finance-oauth.mjs";

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); });

function b64(value: Uint8Array) {
  return Buffer.from(value).toString("base64url");
}

/** Mirror of yoraito-core's "s1" sealed payload, for the test auth service. */
function sealForTest(payload: unknown, publicKeyB64: string, aad: string) {
  const ephemeral = createECDH("prime256v1");
  ephemeral.generateKeys();
  const shared = ephemeral.computeSecret(Buffer.from(publicKeyB64, "base64url"));
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.alloc(0), Buffer.from("yoraito-token-handoff-v1"), 32));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()]);
  return `s1.${b64(ephemeral.getPublicKey(null, "uncompressed"))}.${b64(nonce)}.${b64(ciphertext)}`;
}

async function fakeAuthService(providers: Record<string, { client_id: string; tenant?: string }>) {
  const server = createServer((request, response) => {
    if (request.url === "/config") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ providers }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push({ close: () => new Promise((resolve) => server.close(() => resolve())) });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

async function deliver(url: string, payload: Record<string, unknown>) {
  const authorize = new URL(url);
  const redirectUri = authorize.searchParams.get("redirect_uri")!;
  const state = authorize.searchParams.get("state")!;
  const [, nonce, port, publicKey] = state.split(".");
  const sealed = sealForTest(payload, publicKey!, nonce!);
  const response = await fetch(`http://127.0.0.1:${port}/oauth/hosted?state=${encodeURIComponent(state)}&sealed=${encodeURIComponent(sealed)}`);
  expect(response.status).toBe(200);
  return { authorize, redirectUri, state };
}

describe("Hosted connector OAuth through the Yoraito auth service", () => {
  test("uses Yoraito's client ID, seals the tokens to the local key and keeps no client secret", async () => {
    const base = await fakeAuthService({ google: { client_id: "yoraito-google" }, microsoft: { client_id: "yoraito-ms", tenant: "common" }, gusto: { client_id: "yoraito-gusto" }, quickbooks: { client_id: "yoraito-qb" } });
    const result = await runHostedConnectorOAuth({
      id: "google",
      authServiceUrl: base,
      openExternal: async (url: string) => {
        const { authorize, redirectUri } = await deliver(url, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, scope: "gmail.readonly drive.readonly" });
        expect(authorize.searchParams.get("client_id")).toBe("yoraito-google");
        expect(redirectUri).toBe(`${base}/oauth/callback/google`);
      },
    });
    expect(result.config).toMatchObject({ hosted: true, clientId: "yoraito-google", clientSecret: "", authServiceUrl: base });
    expect(result.tokens).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1", expiresIn: 3600 });
  });

  test("QuickBooks hosted login returns the realm id sealed by the auth service", async () => {
    const base = await fakeAuthService({ quickbooks: { client_id: "yoraito-qb" } });
    const result = await runHostedConnectorOAuth({
      id: "quickbooks",
      authServiceUrl: base,
      openExternal: async (url: string) => {
        const { redirectUri } = await deliver(url, { access_token: "qb-access", refresh_token: "qb-refresh", expires_in: 3600, realmId: "934145" });
        expect(redirectUri).toBe(`${base}/qbo/callback`);
      },
    });
    expect(result.params.realmId).toBe("934145");
    expect(result.tokens.refreshToken).toBe("qb-refresh");
  });

  test("tells the person why the connection was not completed, in the browser and in the app", async () => {
    const base = await fakeAuthService({ quickbooks: { client_id: "yoraito-qb" } });
    for (const [code, expected] of [
      ["access_denied", "cancelled or access was not allowed"],
      ["missing_code", "pick a company"],
      ["intuit_400", "(intuit_400)"],
    ] as const) {
      let page = "";
      await expect(runHostedConnectorOAuth({
        id: "quickbooks",
        authServiceUrl: base,
        openExternal: async (url: string) => {
          const state = new URL(url).searchParams.get("state")!;
          const response = await fetch(`http://127.0.0.1:${state.split(".")[2]}/oauth/qbo/hosted?state=${encodeURIComponent(state)}&error=${code}`);
          expect(response.status).toBe(400);
          page = await response.text();
        },
      })).rejects.toThrow(expected);
      expect(page).toContain("QuickBooks was not connected");
      expect(page).toContain(expected);
    }
  });

  test("waits long enough for a first sign-in with a verification code", () => {
    expect(SIGN_IN_TIMEOUT_MS).toBeGreaterThanOrEqual(15 * 60_000);
  });

  test("the web version uses the same sign-in code as the desktop app", async () => {
    const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
    expect(await read("../../../packages/finance-workbench/src/oauth.mjs")).toBe(await read("../../desktop/electron/finance-oauth.mjs"));
  });

  test("rejects a mismatched state or a tampered sealed payload", async () => {
    const base = await fakeAuthService({ gusto: { client_id: "yoraito-gusto" } });
    await expect(runHostedConnectorOAuth({
      id: "gusto",
      authServiceUrl: base,
      openExternal: async (url: string) => {
        const authorize = new URL(url);
        const port = authorize.searchParams.get("state")!.split(".")[2];
        setTimeout(() => { void fetch(`http://127.0.0.1:${port}/oauth/hosted?state=wrong&sealed=s1.a.b.c`).catch(() => undefined); }, 10);
      },
    })).rejects.toThrow("state");
    const { privateKey } = await import("node:crypto").then(({ createECDH }) => {
      const ecdh = createECDH("prime256v1");
      ecdh.generateKeys();
      return { privateKey: ecdh };
    });
    expect(() => openSealed("s1.a.b.c", privateKey, "nonce")).toThrow();
  });
});
