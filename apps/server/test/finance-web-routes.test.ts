import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { ApiError } from "../src/errors";
import { financeArtifactRoots, financeWebAvailable, resetFinanceWebForTests } from "../src/finance-web";
import { FINANCE_COMMAND_SCOPES, registerFinanceRoutes, safeUploadName } from "../src/routes/finance";
import { matchRoute, type RequestContext, type Route } from "../src/routes/registry";
import type { ServerConfig, TokenScope } from "../src/types";

const FAKE_SERVER = join(import.meta.dir, "fixtures", "fake-finance-mcp.mjs");
const KEYS = ["OPENWORK_DESKTOP_DISTRIBUTION", "YORAITO_WEB_WORKBENCH", "YORAITO_FINANCE_MCP_SERVER", "YORAITO_FINANCE_MCP_RUNTIME", "YORAITO_FINANCE_DIR", "YORAITO_WEB_SECRET_KEY", "YORAITO_FLOW_DIR", "YORAITO_WEB_PUBLIC_URL", "YORAITO_QB_CLIENT_ID", "YORAITO_QB_CLIENT_SECRET"] as const;
const saved: Record<string, string | undefined> = {};

function rank(scope: TokenScope): number {
  return scope === "viewer" ? 1 : scope === "collaborator" ? 2 : 3;
}

function setup(overrides: Partial<ServerConfig> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-web-finance-"));
  const workspace = join(dir, "workspace");
  mkdirSync(workspace, { recursive: true });
  process.env.OPENWORK_DESKTOP_DISTRIBUTION = "yoraito";
  process.env.YORAITO_WEB_WORKBENCH = "1";
  process.env.YORAITO_FINANCE_MCP_SERVER = FAKE_SERVER;
  process.env.YORAITO_FINANCE_MCP_RUNTIME = "bun";
  process.env.YORAITO_FINANCE_DIR = join(dir, "finance");
  delete process.env.YORAITO_WEB_SECRET_KEY;
  delete process.env.YORAITO_FLOW_DIR;
  delete process.env.YORAITO_WEB_PUBLIC_URL;
  const config = { readOnly: false, workspaces: [{ id: "w", name: "w", path: workspace, preset: "", workspaceType: "local" }], authorizedRoots: [], ...overrides } as unknown as ServerConfig;
  const routes: Route[] = [];
  registerFinanceRoutes({
    routes,
    config,
    jsonResponse: (data, status = 200) => Response.json(data, { status }),
    readJsonBody: (request) => request.json(),
    ensureWritable: (current) => { if (current.readOnly) throw new ApiError(403, "read_only", "Server is read-only"); },
    requireClientScope: (ctx: RequestContext, required: TokenScope) => {
      if (!ctx.actor?.scope || rank(ctx.actor.scope) < rank(required)) throw new ApiError(403, "forbidden", "Insufficient token scope");
    },
  });
  async function call(method: string, path: string, options: { scope?: TokenScope; body?: unknown; raw?: Uint8Array } = {}) {
    const url = new URL(`http://127.0.0.1${path}`);
    const route = matchRoute(routes, method, url.pathname);
    if (!route) return { status: 404, body: null as any };
    const request = new Request(url, {
      method,
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
      headers: options.raw ? { "content-length": String(options.raw.byteLength) } : undefined,
    });
    const ctx = { request, url, params: route.params, config, actor: { type: "remote", scope: options.scope ?? "owner" } } as unknown as RequestContext;
    try {
      const response = await route.handler(ctx);
      const isJson = (response.headers.get("content-type") ?? "").includes("json");
      return { status: response.status, body: (isJson ? await response.json() : await response.text()) as any };
    } catch (error) {
      if (error instanceof ApiError) return { status: error.status, body: { code: error.code, message: error.message } as any };
      throw error;
    }
  }
  return { dir, workspace, config, call };
}

describe("web version: the Flows workbench over HTTP", () => {
  beforeEach(() => { for (const key of KEYS) saved[key] = process.env[key]; });
  afterEach(() => {
    resetFinanceWebForTests();
    for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  });

  test("is on only under `openwork-server web`, for the YoraitoWork build, with a finance server", () => {
    const env = { OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_WEB_WORKBENCH: "1", YORAITO_FINANCE_MCP_SERVER: FAKE_SERVER };
    expect(financeWebAvailable(env)).toBe(true);
    expect(financeWebAvailable({ ...env, YORAITO_WEB_WORKBENCH: undefined })).toBe(false); // the desktop's own server
    expect(financeWebAvailable({ ...env, OPENWORK_DESKTOP_DISTRIBUTION: "public" })).toBe(false);
    expect(financeWebAvailable({ ...env, YORAITO_FINANCE_MCP_SERVER: join(tmpdir(), "missing.mjs") })).toBe(false);
  });

  test("status says whether it is on", async () => {
    const { call } = setup();
    expect((await call("GET", "/finance/status", { scope: "viewer" })).body).toEqual({ enabled: true, oauthNeedsSameComputer: true, oauthRedirectUri: null });
    delete process.env.YORAITO_WEB_WORKBENCH;
    expect((await call("GET", "/finance/status", { scope: "viewer" })).body).toEqual({ enabled: false });
    const off = await call("POST", "/finance/command/financeFlowList", { scope: "viewer", body: { args: [] } });
    expect(off.status).toBe(404);
    expect(off.body.code).toBe("finance_unavailable");
  });

  test("a command reaches the finance server with the client's folders, the connectors and the actor", async () => {
    const { dir, call } = setup();
    const saved = await call("POST", "/finance/command/financeConnectorSave", { scope: "owner", body: { args: ["tally", { mode: "file", company: "Demo Co" }] } });
    expect(saved.status).toBe(200);
    const runs = await call("POST", "/finance/command/financeFlowRuns", { scope: "viewer", body: { args: ["month-end"] } });
    expect(runs.status).toBe(200);
    expect(runs.body.result).toMatchObject({
      tool: "finance_flow_runs",
      args: { flowId: "month-end" },
      env: { flowDir: join(dir, "finance", "clients", "default", "flows"), surface: "workbench", tallyCompany: "Demo Co", roles: "admin,preparer,reviewer,auditor" },
    });
    // The credentials are on disk only encrypted, under the web's own file name.
    const stored = readFileSync(join(dir, "finance", "clients", "default", "connectors.web.enc"));
    expect(stored.includes(Buffer.from("Demo Co"))).toBe(false);
    const failed = await call("POST", "/finance/command/financeFlowResume", { scope: "collaborator", body: { args: ["r1", "a1"] } });
    expect(failed.status).toBe(400);
    expect(failed.body.message).toContain("not waiting for approval");
  }, 30_000);

  test("each command needs its scope, and unknown or desktop-only commands are refused", async () => {
    const { call } = setup();
    expect((await call("POST", "/finance/command/financeFlowRunStored", { scope: "viewer", body: { args: ["f", {}] } })).status).toBe(403);
    expect((await call("POST", "/finance/command/financeConnectorSave", { scope: "collaborator", body: { args: ["tally", {}] } })).status).toBe(403);
    expect((await call("POST", "/finance/command/financeActorSaveRoles", { scope: "collaborator", body: { args: [["admin"]] } })).status).toBe(403);
    expect((await call("POST", "/finance/command/getOpenworkUiMcpCommand", { scope: "owner", body: { args: [] } })).status).toBe(404);
    expect((await call("POST", "/finance/command/constructor", { scope: "owner", body: { args: [] } })).status).toBe(404);
    const demo = await call("POST", "/finance/command/financeBrowserDemo", { scope: "owner", body: { args: [{ action: "read" }] } });
    expect(demo.body.message).toContain("needs the desktop app");
    expect(FINANCE_COMMAND_SCOPES.financeConnectorList).toBe("viewer");
  });

  test("a read-only server still reads but refuses changes", async () => {
    const { call } = setup({ readOnly: true });
    expect((await call("POST", "/finance/command/financeClientList", { scope: "owner", body: { args: [] } })).status).toBe(200);
    expect((await call("POST", "/finance/command/financeClientCreate", { scope: "owner", body: { args: [{ name: "B" }] } })).status).toBe(403);
    expect((await call("POST", "/finance/upload?name=a.csv", { scope: "owner", raw: new Uint8Array([1]) })).status).toBe(403);
  });

  test("an uploaded file lands in the active client's folder and can be read back; files elsewhere cannot", async () => {
    const { dir, workspace, call } = setup();
    const uploaded = await call("POST", "/finance/upload?name=..%2F..%2FSeptember%20register.xlsx", { scope: "collaborator", raw: new Uint8Array([80, 75, 3, 4]) });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.name).toBe("September register.xlsx");
    expect(uploaded.body.path.startsWith(join(dir, "finance", "clients", "default", "uploads"))).toBe(true);
    const read = await call("POST", "/finance/command/financeArtifactRead", { scope: "viewer", body: { args: [uploaded.body.path] } });
    expect(read.body.result).toMatchObject({ kind: "binary", encoding: "base64", data: Buffer.from([80, 75, 3, 4]).toString("base64") });
    writeFileSync(join(workspace, "out.csv"), "a\n1\n");
    const inWorkspace = await call("POST", "/finance/command/financeArtifactRead", { scope: "viewer", body: { args: [join(workspace, "out.csv")] } });
    expect(inWorkspace.body.result).toMatchObject({ kind: "text", data: "a\n1\n" });
    writeFileSync(join(dir, "elsewhere.txt"), "private");
    const outside = await call("POST", "/finance/command/financeArtifactRead", { scope: "viewer", body: { args: [join(dir, "elsewhere.txt")] } });
    expect(outside.status).toBe(400);
    expect(outside.body.message).toContain("outside the folders");
    expect((await call("POST", "/finance/upload?name=", { scope: "collaborator", raw: new Uint8Array([1]) })).status).toBe(400);
    expect((await call("POST", "/finance/upload?name=a.csv", { scope: "viewer", raw: new Uint8Array([1]) })).status).toBe(403);
  });

  test("a provider sign-in that cannot start reports why, and only the owner may start one", async () => {
    // Without the firm's own app keys the sign-in goes through Yoraito's service; here nothing answers at its address.
    const before = process.env.YORAITO_AUTH_SERVICE_URL;
    process.env.YORAITO_AUTH_SERVICE_URL = "http://127.0.0.1:1";
    const { call } = setup();
    try {
      expect((await call("POST", "/finance/oauth/quickbooks", { scope: "collaborator" })).status).toBe(403);
      const unreachable = await call("POST", "/finance/oauth/quickbooks", { scope: "owner" });
      expect(unreachable.status).toBe(400);
      expect(unreachable.body.message).toContain("sign-in service is not reachable");
    } finally {
      if (before === undefined) delete process.env.YORAITO_AUTH_SERVICE_URL;
      else process.env.YORAITO_AUTH_SERVICE_URL = before;
    }
    expect((await call("GET", "/finance/oauth/nope", { scope: "owner" })).status).toBe(404);
  });

  test("every workbench command has a scope, and every scoped command exists", async () => {
    const { createFinanceWorkbench, createKeyFileSecretBox } = await import("@openwork/finance-workbench");
    const workbench = createFinanceWorkbench({
      root: join(tmpdir(), "unused-finance"),
      secrets: createKeyFileSecretBox({ keyBase64: Buffer.alloc(32).toString("base64") }),
      sidecar: () => ({ command: "node", args: [], env: {} }),
      callTool: async () => null,
    });
    // Connecting by sign-in page has its own route (/finance/oauth/<id>), not a command.
    const commands = Object.keys(workbench.commands).filter((name) => name !== "financeConnectorOAuth");
    expect(Object.keys(FINANCE_COMMAND_SCOPES).sort()).toEqual(commands.sort());
    expect(Object.hasOwn(FINANCE_COMMAND_SCOPES, "financeConnectorOAuth")).toBe(false);
  });

  test("folders: the starting points, their sub-folders, and nothing outside them", async () => {
    const { dir, workspace, call } = setup();
    mkdirSync(join(workspace, "Clients", "Ambu"), { recursive: true });
    mkdirSync(join(workspace, "Clients", "Demo"), { recursive: true });
    writeFileSync(join(workspace, "Clients", "note.txt"), "a file, not a folder");
    mkdirSync(join(dir, "private"), { recursive: true });
    const start = await call("GET", "/finance/folders", { scope: "viewer" });
    expect(start.status).toBe(200);
    expect(start.body.path).toBeNull();
    const roots = start.body.folders.map((folder: { path: string }) => folder.path);
    expect(roots.some((root: string) => root.endsWith("workspace"))).toBe(true);
    const workspaceRoot = roots.find((root: string) => root.endsWith("workspace"));
    const top = await call("GET", `/finance/folders?path=${encodeURIComponent(workspaceRoot)}`, { scope: "viewer" });
    expect(top.body.parent).toBeNull();
    expect(top.body.folders.map((folder: { name: string }) => folder.name)).toEqual(["Clients"]);
    const clients = await call("GET", `/finance/folders?path=${encodeURIComponent(join(workspaceRoot, "Clients"))}`, { scope: "viewer" });
    expect(clients.body.folders.map((folder: { name: string }) => folder.name)).toEqual(["Ambu", "Demo"]);
    expect(clients.body.parent).toBe(workspaceRoot);
    const outside = await call("GET", `/finance/folders?path=${encodeURIComponent(join(dir, "private"))}`, { scope: "viewer" });
    expect(outside.status).toBe(400);
    expect(outside.body.message).toContain("outside the folders");
    const sneaky = await call("GET", `/finance/folders?path=${encodeURIComponent(join(workspaceRoot, "..", "private"))}`, { scope: "viewer" });
    expect(sneaky.status).toBe(400);
    expect((await call("GET", "/finance/folders?path=Clients", { scope: "viewer" })).status).toBe(400);
  });

  test("sign-in through the server's public address: works once, from any computer", async () => {
    const { dir, call } = setup();
    process.env.YORAITO_WEB_PUBLIC_URL = "https://yoraito.example.com/";
    process.env.YORAITO_QB_CLIENT_ID = "qb-client";
    process.env.YORAITO_QB_CLIENT_SECRET = "qb-secret";
    const exchanged: Array<{ url: string; body: string }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      exchanged.push({ url: String(input), body: String(init?.body ?? "") });
      return Response.json({ access_token: "at", refresh_token: "rt-from-intuit", expires_in: 3600 });
    }) as typeof fetch;
    try {
      const status = await call("GET", "/finance/status", { scope: "viewer" });
      expect(status.body).toMatchObject({ oauthNeedsSameComputer: false, oauthRedirectUri: "https://yoraito.example.com/finance/oauth-callback" });
      const started = await call("POST", "/finance/oauth/quickbooks", { scope: "owner" });
      expect(started.status).toBe(200);
      const signIn = new URL(started.body.url);
      expect(signIn.origin).toBe("https://appcenter.intuit.com");
      expect(signIn.searchParams.get("redirect_uri")).toBe("https://yoraito.example.com/finance/oauth-callback");
      const state = signIn.searchParams.get("state")!;
      const wrong = await call("GET", "/finance/oauth-callback?code=c1&state=not-it&realmId=9", {});
      expect(wrong.status).toBe(400);
      expect(wrong.body).toContain("expired or was already used");
      const back = await call("GET", `/finance/oauth-callback?code=c1&state=${encodeURIComponent(state)}&realmId=9341`, {});
      expect(back.status).toBe(200);
      expect(back.body).toContain("Connected");
      expect(exchanged).toHaveLength(1);
      expect(exchanged[0]!.url).toContain("oauth.platform.intuit.com");
      expect(exchanged[0]!.body).toContain("redirect_uri=https%3A%2F%2Fyoraito.example.com%2Ffinance%2Foauth-callback");
      const again = await call("GET", `/finance/oauth-callback?code=c1&state=${encodeURIComponent(state)}&realmId=9341`, {});
      expect(again.status).toBe(400);
      const polled = await call("GET", `/finance/oauth/${started.body.attemptId}`, { scope: "owner" });
      expect(polled.body.status).toBe("done");
      const connectors = await call("POST", "/finance/command/financeConnectorList", { scope: "viewer", body: { args: [] } });
      const quickbooks = connectors.body.result.find((item: { id: string }) => item.id === "quickbooks");
      expect(quickbooks).toMatchObject({ configured: true, values: { realmId: "9341", clientId: "qb-client" }, secrets: { clientSecret: true, refreshToken: true } });
      const stored = readFileSync(join(dir, "finance", "clients", "default", "connectors.web.enc"));
      expect(stored.includes(Buffer.from("rt-from-intuit"))).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a public address that is not https is ignored, so sign-in stays on the server's computer", async () => {
    const { call } = setup();
    process.env.YORAITO_WEB_PUBLIC_URL = "http://192.168.1.20:8787";
    expect((await call("GET", "/finance/status", { scope: "viewer" })).body).toMatchObject({ oauthNeedsSameComputer: true, oauthRedirectUri: null });
    process.env.YORAITO_WEB_PUBLIC_URL = "http://localhost:8787";
    expect((await call("GET", "/finance/status", { scope: "viewer" })).body.oauthRedirectUri).toBe("http://localhost:8787/finance/oauth-callback");
  });

  test("helpers: upload names lose folders and odd characters; artifact roots include the workspaces", () => {
    expect(safeUploadName("C:\\Users\\x\\bank.csv")).toBe("bank.csv");
    expect(safeUploadName("a<b>.csv")).toBe("a_b_.csv");
    expect(() => safeUploadName("..")).toThrow();
    const roots = financeArtifactRoots({ workspaces: [{ path: "/w" }] as never, authorizedRoots: ["/shared"] }, { YORAITO_FINANCE_DIR: "/data/finance", YORAITO_WEB_ARTIFACT_ROOTS: "/exports" });
    expect(roots).toEqual(["/data/finance", "/w", "/shared", "/exports"]);
  });
});

describe("web version: calling the finance server", () => {
  const spec = { command: process.execPath, args: [FAKE_SERVER], env: { ...process.env } as Record<string, string> };

  test("takes a reply past the SDK's 10 MB default (a big month's flow run)", async () => {
    const { callFinanceTool } = await import("../src/finance-web");
    const reply = await callFinanceTool(spec, "fake_big_reply", {}) as { rows: string };
    expect(reply.rows.length).toBe(12 * 1024 * 1024);
  }, 60_000);

  test("reads the server's stderr, so a chatty server does not stall, and says it when the server dies", async () => {
    const { callFinanceTool } = await import("../src/finance-web");
    expect(await callFinanceTool(spec, "fake_noisy", {})).toEqual({ ok: true });
    const failed = await callFinanceTool(spec, "fake_dies", {}).catch((error: Error) => error);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toContain("The finance server said: out of memory reading Delivered Orders");
  }, 60_000);
});

describe("the desktop's server starts without the web workbench", () => {
  test("finance-web.ts loads @openwork/finance-workbench only when a web Flows route needs it", async () => {
    // The desktop app runs this server but does not ship the web workbench; a top-level import of it stopped the
    // desktop app from starting ("Cannot find package '@openwork/finance-workbench'").
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../src/finance-web.ts", import.meta.url), "utf8");
    const runtimeImports = source.split(/\r?\n/).filter((line) => /^import\s/.test(line) && line.includes("@openwork/finance-workbench") && !/^import\s+type\s/.test(line));
    expect(runtimeImports).toEqual([]);
    expect(source).toContain('await import("@openwork/finance-workbench")');
  });
});
