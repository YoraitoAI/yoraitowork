import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, test } from "bun:test";

import { FINANCE_MCP_NAME, FINANCE_SERVER_ENV_KEYS, builtinFinanceMcp, mergeBuiltinFinanceMcp } from "../src/builtin-finance-mcp";

function serverFile() {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-finance-mcp-"));
  const path = join(dir, "server.mjs");
  writeFileSync(path, "");
  return path;
}

describe("built-in finance MCP", () => {
  test("stays off when the desktop has not supplied a server path", () => {
    expect(builtinFinanceMcp({})).toBeNull();
    expect(builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: "/does/not/exist" })).toBeNull();
  });

  test("uses bun in development", () => {
    const path = serverFile();
    const builtin = builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "bun" });
    expect(builtin?.name).toBe(FINANCE_MCP_NAME);
    expect(builtin?.config).toMatchObject({ type: "local", enabled: true, command: ["bun", path] });
  });

  test("uses Electron-as-Node when packaged", () => {
    const path = serverFile();
    const builtin = builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "electron" });
    expect(builtin?.config).toMatchObject({ type: "local", command: [process.execPath, path], environment: { ELECTRON_RUN_AS_NODE: "1" } });
  });

  test("runtime user config overrides the built-in entry", () => {
    const path = serverFile();
    const mcp = mergeBuiltinFinanceMcp(
      { [FINANCE_MCP_NAME]: { type: "local", command: ["custom"] } },
      { OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "bun" },
    ) as Record<string, { command: string[]; type?: string }>;
    expect(mcp[FINANCE_MCP_NAME]?.command).toEqual(["custom"]);
    expect(mcp[FINANCE_MCP_NAME]?.type).toBe("local");
  });

  test("the Yoraito build adds the entry when the server file exists", () => {
    const path = serverFile();
    const mcp = mergeBuiltinFinanceMcp({}, { OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "bun" });
    expect(Object.keys(mcp)).toEqual([FINANCE_MCP_NAME]);
    expect(mcp[FINANCE_MCP_NAME]).toMatchObject({ type: "local", enabled: true, command: ["bun", path] });
  });

  test("plain OpenWork never gets the entry, even with the server path set", () => {
    const path = serverFile();
    const env = { YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "bun" };
    expect(mergeBuiltinFinanceMcp({}, env)).toEqual({});
    expect(mergeBuiltinFinanceMcp({}, { ...env, OPENWORK_DESKTOP_DISTRIBUTION: "public" })).toEqual({});
    expect(mergeBuiltinFinanceMcp({ other: { type: "local" } }, { ...env, OPENWORK_DESKTOP_DISTRIBUTION: "cloud" })).toEqual({ other: { type: "local" } });
  });
});

describe("built-in finance MCP: DuckDB for the data tools", () => {
  function installWithDuckdb() {
    const path = serverFile();
    const root = join(path, "..", "duckdb-runtime");
    const modulePath = join(root, "node_modules", "@duckdb", "node-api", "lib", "index.js");
    mkdirSync(join(modulePath, ".."), { recursive: true });
    writeFileSync(modulePath, "");
    return { path, root, modulePath };
  }

  test("tells the server where the shipped DuckDB is, wherever the app is installed", () => {
    const { path, root, modulePath } = installWithDuckdb();
    const builtin = builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "electron" });
    expect(builtin?.config).toMatchObject({
      environment: { ELECTRON_RUN_AS_NODE: "1", NODE_PATH: root, YORAITO_DUCKDB_MODULE_PATH: modulePath },
    });
  });

  test("keeps an existing NODE_PATH after the runtime folder", () => {
    const { path, root } = installWithDuckdb();
    const builtin = builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "electron", NODE_PATH: "/somewhere" });
    expect((builtin?.config.environment as Record<string, string>).NODE_PATH).toBe([root, "/somewhere"].join(delimiter));
  });

  test("without a shipped runtime (a dev checkout) nothing is added", () => {
    const builtin = builtinFinanceMcp({ YORAITO_FINANCE_MCP_SERVER: serverFile(), YORAITO_FINANCE_MCP_RUNTIME: "bun" });
    expect(builtin?.config).not.toHaveProperty("environment");
  });
});

describe("built-in finance MCP: storage and identity reach the server", () => {
  const stored = Object.fromEntries(FINANCE_SERVER_ENV_KEYS.map((key) => [key, `/finance/active/${key.toLowerCase()}`]));
  const environmentOf = (env: Record<string, string | undefined>) => (builtinFinanceMcp(env)?.config.environment ?? {}) as Record<string, string>;

  test("passes the folders, the ledger path, the model surface and the actor to the server the engine starts", () => {
    const environment = environmentOf({ YORAITO_FINANCE_MCP_SERVER: serverFile(), YORAITO_FINANCE_MCP_RUNTIME: "electron", ...stored });
    for (const key of FINANCE_SERVER_ENV_KEYS) expect(environment[key]).toBe(stored[key]);
    expect(environment.YORAITO_LEDGER_PATH).toContain("ledger");
    expect(environment.ELECTRON_RUN_AS_NODE).toBe("1");
  });

  test("never passes a signing key, the pack-signing folder or the scripted-run switch", () => {
    const environment = environmentOf({
      YORAITO_FINANCE_MCP_SERVER: serverFile(), YORAITO_FINANCE_MCP_RUNTIME: "electron", ...stored,
      YORAITO_ACTOR_SIGNING_KEY: "secret-key", YORAITO_PACK_SIGNING_KEY_DIR: "/keys", YORAITO_EXTRA_TOOLS: "finance.journal.approve",
      OPENWORK_ENCRYPTION_KEY: "another-secret",
    });
    for (const key of ["YORAITO_ACTOR_SIGNING_KEY", "YORAITO_PACK_SIGNING_KEY_DIR", "YORAITO_EXTRA_TOOLS", "OPENWORK_ENCRYPTION_KEY"]) expect(environment[key]).toBeUndefined();
    expect(JSON.stringify(environment)).not.toContain("secret");
  });

  test("does not pass the model surface, so the agent keeps the finance tools it has", () => {
    const environment = environmentOf({ YORAITO_FINANCE_MCP_SERVER: serverFile(), YORAITO_FINANCE_MCP_RUNTIME: "electron", YORAITO_MODEL_SURFACE: "flow-analysis", ...stored });
    expect(environment.YORAITO_MODEL_SURFACE).toBeUndefined();
  });

  test("passes only what is set, and ignores blanks", () => {
    const environment = environmentOf({ YORAITO_FINANCE_MCP_SERVER: serverFile(), YORAITO_FINANCE_MCP_RUNTIME: "electron", YORAITO_LEDGER_PATH: "  ", YORAITO_FLOW_DIR: "/flows" });
    expect(environment.YORAITO_FLOW_DIR).toBe("/flows");
    expect("YORAITO_LEDGER_PATH" in environment).toBe(false);
  });

  test("the key list names the ledger and the actor, so a rename in one place cannot silently drop them", () => {
    for (const key of ["YORAITO_LEDGER_PATH", "YORAITO_FLOW_DIR", "YORAITO_DATA_DIR", "YORAITO_ACTOR_ID", "YORAITO_ACTOR_NAME", "YORAITO_ACTOR_ROLES"]) {
      expect(FINANCE_SERVER_ENV_KEYS).toContain(key as never);
    }
  });
});
