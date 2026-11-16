import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createQuickBooksClient, resetQuickBooksSessions } from "../src/finance/connectors/quickbooks/client";
import { HANDOFF_FILE_ENV, HANDOFF_KEY_ENV, decryptHandoff } from "../src/finance/connectors/token-handoff";
// @ts-expect-error — plain ESM module of the desktop app, free of Electron imports.
import { applyTokenHandoff, createTokenHandoff } from "../../desktop/electron/finance-token-handoff.mjs";
// @ts-expect-error — plain ESM test helper.
import { startFakeQuickBooks } from "../test-support/fake-quickbooks.mjs";

let server: Awaited<ReturnType<typeof startFakeQuickBooks>>;
let dir: string;

beforeEach(async () => {
  resetQuickBooksSessions();
  server = await startFakeQuickBooks({ port: 0 });
  server.state.rotateRefreshTokens = true;
  server.state.accessTokenSeconds = 30; // short enough that every call signs in again
  dir = mkdtempSync(join(tmpdir(), "yoraito-token-"));
});
afterEach(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
  delete process.env[HANDOFF_FILE_ENV];
  delete process.env[HANDOFF_KEY_ENV];
});

const config = (refreshToken = "refresh") => ({
  clientId: "client", clientSecret: "secret", refreshToken, realmId: "realm-1",
  apiBaseUrl: `${server.url}/v3`, oauthBaseUrl: `${server.url}/oauth2/v1/tokens/bearer`,
});

describe("QuickBooks refresh-token rotation", () => {
  test("a later call uses the token an earlier call was given, not the one it started with", async () => {
    await createQuickBooksClient(config()).getCompany();
    expect(server.state.currentRefreshToken).toBe("refresh-1");
    // A new client is made for every tool call, still configured with the original token.
    await createQuickBooksClient(config()).getCompany();
    await createQuickBooksClient(config()).getCompany();
    expect(server.state.rotations).toBe(3);
    expect(server.state.lastRefreshToken).toBe("refresh-2");
  });

  test("a sign-in that is still valid is reused instead of signing in again", async () => {
    server.state.accessTokenSeconds = 3600;
    await createQuickBooksClient(config()).getCompany();
    await createQuickBooksClient(config()).getCompany();
    expect(server.state.tokenRequests).toBe(1);
  });

  test("a different configured token (QuickBooks was reconnected) starts again from that token", async () => {
    await createQuickBooksClient(config()).getCompany();
    server.state.currentRefreshToken = "after-reconnect";
    await createQuickBooksClient(config("after-reconnect")).getCompany();
    expect(server.state.lastRefreshToken).toBe("after-reconnect");
  });

  test("a token QuickBooks no longer accepts says to reconnect, with the status", async () => {
    server.state.currentRefreshToken = "someone-else-replaced-it";
    await expect(createQuickBooksClient(config()).getCompany()).rejects.toMatchObject({
      code: "auth",
      status: 400,
      message: expect.stringContaining("Reconnect QuickBooks in Settings"),
    });
  });
});

describe("handing a replaced token back to the desktop", () => {
  test("writes it encrypted, keeps only the latest, and leaves nothing readable", async () => {
    const file = join(dir, "handoff.enc");
    const key = "ab".repeat(32);
    process.env[HANDOFF_FILE_ENV] = file;
    process.env[HANDOFF_KEY_ENV] = key;
    await createQuickBooksClient(config()).getCompany();
    expect(await decryptHandoff(readFileSync(file), key)).toEqual({ quickbooks: { refreshToken: "refresh-1" } });
    await createQuickBooksClient(config()).getCompany();
    expect(await decryptHandoff(readFileSync(file), key)).toEqual({ quickbooks: { refreshToken: "refresh-2" } });
    expect(readFileSync(file).toString("latin1")).not.toContain("refresh-");
    await expect(decryptHandoff(readFileSync(file), "cd".repeat(32))).rejects.toThrow();
  });

  test("does nothing without a hand-off, so chat and tests are unchanged", async () => {
    await createQuickBooksClient(config()).getCompany();
    expect(existsSync(join(dir, "handoff.enc"))).toBe(false);
  });

  test("a token that cannot be saved is an error that says so", async () => {
    writeFileSync(join(dir, "afile"), "x");
    process.env[HANDOFF_FILE_ENV] = join(dir, "afile", "handoff.enc"); // a folder cannot be made inside a file
    process.env[HANDOFF_KEY_ENV] = "ab".repeat(32);
    await expect(createQuickBooksClient(config()).getCompany()).rejects.toThrow("issued a new sign-in token but it could not be saved");
  });

  test("the desktop reads what the engine wrote, saves it, and removes the file", async () => {
    const handoff = createTokenHandoff(dir);
    expect(await handoff.collect()).toBeNull(); // nothing replaced yet
    Object.assign(process.env, handoff.env);
    await createQuickBooksClient(config()).getCompany();
    expect(existsSync(handoff.env[HANDOFF_FILE_ENV])).toBe(true);
    const collected = await handoff.collect();
    expect(collected).toEqual({ quickbooks: { refreshToken: "refresh-1" } });
    expect(existsSync(handoff.env[HANDOFF_FILE_ENV])).toBe(false);

    const saved: Array<[string, unknown]> = [];
    const applied = await applyTokenHandoff(collected, {
      save: async (id: string, patch: unknown) => { saved.push([id, patch]); },
      values: async () => ({ realmId: "realm-1" }),
    });
    expect(applied).toEqual(["quickbooks"]);
    expect(saved).toEqual([["quickbooks", { refreshToken: "refresh-1" }]]);
  });

  test("a connector that is no longer saved is not recreated from a token alone", async () => {
    const saved: unknown[] = [];
    const applied = await applyTokenHandoff({ quickbooks: { refreshToken: "x" } }, {
      save: async (...args: unknown[]) => { saved.push(args); },
      values: async () => ({}),
    });
    expect(applied).toEqual([]);
    expect(saved).toEqual([]);
  });

  test("a hand-off file that was tampered with is refused, and still removed", async () => {
    const handoff = createTokenHandoff(dir);
    Object.assign(process.env, handoff.env);
    await createQuickBooksClient(config()).getCompany();
    const file = handoff.env[HANDOFF_FILE_ENV];
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    writeFileSync(file, bytes);
    await expect(handoff.collect()).rejects.toThrow();
    expect(existsSync(file)).toBe(false);
  });
});
