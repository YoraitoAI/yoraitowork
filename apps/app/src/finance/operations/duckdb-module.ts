import path from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_MODULE = "@duckdb/node-api";

/**
 * What to pass to `import()` for DuckDB. The desktop points YORAITO_DUCKDB_MODULE_PATH at the copy it ships;
 * that is a file path, and on Windows `import()` rejects a bare drive-letter path, so an absolute path is
 * turned into a file URL. A package name or an existing URL is passed through unchanged.
 */
export function duckdbModuleSpecifier(value: string | undefined = process.env.YORAITO_DUCKDB_MODULE_PATH): string {
  const configured = value?.trim();
  if (!configured) return DEFAULT_MODULE;
  return path.isAbsolute(configured) ? pathToFileURL(configured).href : configured;
}
