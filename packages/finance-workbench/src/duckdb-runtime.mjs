// Copied unchanged from apps/desktop/electron/finance-duckdb-runtime.mjs so the server can use it without Electron; keep the two the same.
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * The data tools load DuckDB, which the installer ships in `duckdb-runtime` beside the finance server file. Tell
 * the server where it is when that folder is there. When it is not (a dev checkout, or a server started through
 * YORAITO_FINANCE_MCP_COMMAND), add nothing, so the server resolves `@duckdb/node-api` the normal way instead of
 * failing on a path that does not exist. Same rule as the engine's builtin-finance-mcp.ts.
 */
export function duckdbRuntimeEnv(serverPath, env = process.env) {
  const runtimeDir = path.join(path.dirname(serverPath), "duckdb-runtime");
  const modulePath = path.join(runtimeDir, "node_modules", "@duckdb", "node-api", "lib", "index.js");
  if (!existsSync(modulePath)) return {};
  return {
    NODE_PATH: [runtimeDir, env.NODE_PATH].filter(Boolean).join(path.delimiter),
    YORAITO_DUCKDB_MODULE_PATH: modulePath,
  };
}
