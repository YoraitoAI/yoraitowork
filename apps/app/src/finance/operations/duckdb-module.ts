const DEFAULT_MODULE = "@duckdb/node-api";

/**
 * What to pass to `import()` for DuckDB. The desktop points YORAITO_DUCKDB_MODULE_PATH at the copy it ships;
 * that is a file path, and on Windows `import()` rejects a bare drive-letter path, so an absolute path is
 * turned into a file URL. A package name or an existing URL is passed through unchanged.
 */
export async function duckdbModuleSpecifier(value: string | undefined = process.env.YORAITO_DUCKDB_MODULE_PATH): Promise<string> {
  const configured = value?.trim();
  if (!configured) return DEFAULT_MODULE;
  const { isAbsolute } = await import("node:path");
  if (!isAbsolute(configured)) return configured;
  const { pathToFileURL } = await import("node:url");
  return pathToFileURL(configured).href;
}
