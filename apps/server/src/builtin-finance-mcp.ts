import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

export const FINANCE_MCP_NAME = "yoraito-finance";

export type BuiltinFinanceMcp = {
  name: typeof FINANCE_MCP_NAME;
  config: Record<string, unknown>;
};

type Env = Record<string, string | undefined>;

/**
 * The data tools load DuckDB, which the installer ships in `duckdb-runtime` beside the server file. The server
 * cannot find it by itself, so tell it where it is. The location comes from the server path, so any install
 * layout works. When there is no such folder (a dev checkout), the server resolves DuckDB the normal way.
 */
function duckdbRuntimeEnvironment(serverPath: string, env: Env): Record<string, string> {
  const runtimeDir = join(dirname(serverPath), "duckdb-runtime");
  const modulePath = join(runtimeDir, "node_modules", "@duckdb", "node-api", "lib", "index.js");
  if (!existsSync(modulePath)) return {};
  return {
    NODE_PATH: [runtimeDir, env.NODE_PATH].filter(Boolean).join(delimiter),
    YORAITO_DUCKDB_MODULE_PATH: modulePath,
  };
}

/**
 * The finance MCP is shipped with YoraitoWork, not added through Settings.
 * The desktop sets YORAITO_FINANCE_MCP_SERVER to the bundled or dev path.
 * User config with the same name still wins because callers merge this first.
 */
export function builtinFinanceMcp(env: Env = process.env): BuiltinFinanceMcp | null {
  const serverPath = env.YORAITO_FINANCE_MCP_SERVER?.trim();
  if (!serverPath || !existsSync(serverPath)) return null;

  const explicit = env.YORAITO_FINANCE_MCP_COMMAND?.trim();
  let command: string[];
  if (explicit) {
    try {
      const parsed = JSON.parse(explicit) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((part) => typeof part !== "string")) {
        return null;
      }
      command = parsed as string[];
    } catch {
      return null;
    }
  } else if (env.YORAITO_FINANCE_MCP_RUNTIME === "electron") {
    command = [process.execPath, serverPath];
  } else {
    command = ["bun", serverPath];
  }

  const runtime = env.YORAITO_FINANCE_MCP_RUNTIME === "electron" ? "electron" : "bun";
  const environment = {
    ...(runtime === "electron" ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    ...duckdbRuntimeEnvironment(serverPath, env),
  };
  return {
    name: FINANCE_MCP_NAME,
    config: {
      type: "local",
      enabled: true,
      command,
      ...(Object.keys(environment).length ? { environment } : {}),
      timeout: 30_000,
    },
  };
}

export function mergeBuiltinFinanceMcp(
  mcp: Record<string, Record<string, unknown>> = {},
  env: Env = process.env,
): Record<string, Record<string, unknown>> {
  const builtin = builtinFinanceMcp(env);
  return {
    ...(builtin ? { [builtin.name]: builtin.config } : {}),
    ...mcp,
  };
}
