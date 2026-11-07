import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, test } from "bun:test";

import { FINANCE_MCP_NAME, builtinFinanceMcp, mergeBuiltinFinanceMcp } from "../src/builtin-finance-mcp";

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
      { YORAITO_FINANCE_MCP_SERVER: path, YORAITO_FINANCE_MCP_RUNTIME: "bun" },
    ) as Record<string, { command: string[]; type?: string }>;
    expect(mcp[FINANCE_MCP_NAME]?.command).toEqual(["custom"]);
    expect(mcp[FINANCE_MCP_NAME]?.type).toBe("local");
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
