import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const destination = join(appRoot, "dist-finance-mcp", "pdfium.wasm");
const source = createRequire(import.meta.url).resolve("@hyzyla/pdfium/pdfium.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
console.log(`copied ${source} -> ${destination}`);
// Keep the local OCR packages resolvable beside the standalone sidecar.
for (const name of ["tesseract.js", "tesseract.js-core", "@tesseract.js-data/eng", "bmp-js", "idb-keyval", "is-url", "node-fetch", "opencollective-postinstall", "regenerator-runtime", "wasm-feature-detect", "zlibjs"]) {
  try {
    const packageJson = createRequire(import.meta.url).resolve(`${name}/package.json`);
    const packageRoot = dirname(packageJson);
    const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
    cpSync(packageRoot, target, { recursive: true, dereference: true });
    console.log(`copied ${packageRoot} -> ${target}`);
  } catch {
    // Some packages are optional on a host; the OCR feature reports unavailable if a required package is missing.
  }
}
// Keep DuckDB's native bindings resolvable beside the standalone sidecar.
for (const name of ["@duckdb/node-api", "@duckdb/node-bindings", "@duckdb/node-bindings-darwin-arm64", "@duckdb/node-bindings-darwin-x64"]) {
  try {
    const packageJson = createRequire(import.meta.url).resolve(`${name}/package.json`);
    const packageRoot = dirname(packageJson);
    const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
    cpSync(packageRoot, target, { recursive: true, dereference: true });
    console.log(`copied ${packageRoot} -> ${target}`);
  } catch {
    // The platform binding is copied below through node-api's resolver.
  }
}
try {
  const apiPackage = createRequire(import.meta.url).resolve("@duckdb/node-api/package.json");
  const apiRequire = createRequire(apiPackage);
  for (const name of ["@duckdb/node-bindings", "@duckdb/node-bindings-darwin-arm64", "@duckdb/node-bindings-darwin-x64"]) {
    try {
      const packageRoot = dirname(apiRequire.resolve(`${name}/package.json`));
      const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
      cpSync(packageRoot, target, { recursive: true, dereference: true });
      console.log(`copied ${packageRoot} -> ${target}`);
    } catch { /* not present on this host */ }
  }
} catch { /* DuckDB not installed */ }

try {
  const duckdbRoot = join(appRoot, "dist-finance-mcp", "node_modules", "@duckdb");
  const runtimeRoot = join(appRoot, "dist-finance-mcp", "duckdb-runtime", "node_modules", "@duckdb");
  rmSync(join(appRoot, "dist-finance-mcp", "duckdb-runtime"), { recursive: true, force: true });
  cpSync(duckdbRoot, runtimeRoot, { recursive: true, dereference: true });
  console.log(`copied ${duckdbRoot} -> ${runtimeRoot}`);
} catch (error) {
  console.warn("DuckDB runtime copy skipped", error?.message ?? error);
}
