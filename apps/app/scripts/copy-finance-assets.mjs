import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const destination = join(appRoot, "dist-finance-mcp", "pdfium.wasm");
const source = createRequire(import.meta.url).resolve("@hyzyla/pdfium/pdfium.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
console.log(`copied ${source} -> ${destination}`);
// Keep the local OCR packages resolvable beside the standalone sidecar. tesseract.js and its language data are this app's own
// dependencies; the rest are tesseract.js's dependencies. Under pnpm those do not resolve from the app, so they are resolved from
// tesseract.js's own location, which also picks the versions it was installed with (never a stray node_modules above the repo).
const appRequire = createRequire(import.meta.url);
const tesseractRequire = createRequire(appRequire.resolve("tesseract.js/package.json"));
// The engine, its core and the language data must be there; everything else is the engine's own runtime dependency tree,
// copied whole so a dependency added by an upgrade (or one this list forgot, like node-fetch's whatwg-url) is not missing.
const required = new Set(["tesseract.js", "@tesseract.js-data/eng", "tesseract.js-core"]);
const copied = new Set();
function copyOcrPackage(name, resolvers) {
  if (copied.has(name)) return;
  let packageJson;
  for (const resolver of resolvers) {
    try { packageJson = resolver.resolve(`${name}/package.json`); break; } catch { /* try the next location */ }
  }
  if (!packageJson) {
    // A missing engine, core or language file would ship an app whose OCR fails on first use: stop the build instead.
    if (required.has(name)) throw new Error(`OCR package ${name} could not be found, so the sidecar would ship without working OCR.`);
    console.warn(`OCR package ${name} not found; skipped`);
    return;
  }
  copied.add(name);
  const packageRoot = dirname(packageJson);
  const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
  cpSync(packageRoot, target, { recursive: true, dereference: true });
  console.log(`copied ${packageRoot} -> ${target}`);
  // Its runtime dependencies resolve from where it was installed (under pnpm, not from this app).
  const own = createRequire(packageJson);
  const dependencies = Object.keys(JSON.parse(readFileSync(packageJson, "utf8")).dependencies ?? {});
  for (const dependency of dependencies) copyOcrPackage(dependency, [own, ...resolvers]);
}
for (const name of required) copyOcrPackage(name, name === "tesseract.js-core" ? [tesseractRequire, appRequire] : [appRequire]);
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
let duckdbApiFound = false;
let hostBindingError = null;
try {
  const apiPackage = createRequire(import.meta.url).resolve("@duckdb/node-api/package.json");
  const apiRequire = createRequire(apiPackage);
  duckdbApiFound = true;
  for (const name of ["@duckdb/node-bindings", "@duckdb/node-bindings-darwin-arm64", "@duckdb/node-bindings-darwin-x64"]) {
    try {
      const packageRoot = dirname(apiRequire.resolve(`${name}/package.json`));
      const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
      cpSync(packageRoot, target, { recursive: true, dereference: true });
      console.log(`copied ${packageRoot} -> ${target}`);
    } catch { /* not present on this host */ }
  }
  // The platform binding is a dependency of node-bindings, not of node-api, so under pnpm only node-bindings can
  // resolve it; without this, Windows and Linux builds had no duckdb.node beside the sidecar. Only this host's
  // binding is copied: this folder goes into the installer, and DuckDB loads nothing else.
  try {
    const name = `@duckdb/node-bindings-${process.platform}-${process.arch}`;
    const bindingsRequire = createRequire(apiRequire.resolve("@duckdb/node-bindings/package.json"));
    const packageRoot = dirname(bindingsRequire.resolve(`${name}/package.json`));
    const target = join(appRoot, "dist-finance-mcp", "node_modules", name);
    cpSync(packageRoot, target, { recursive: true, dereference: true });
    console.log(`copied ${packageRoot} -> ${target}`);
  } catch (error) { hostBindingError = error; }
} catch { /* DuckDB not installed */ }
// DuckDB is installed but this host's native binding could not be found (a changed pnpm layout, --ignore-scripts, an
// optional dependency that was skipped). An installer built from it would have no duckdb.node and fail only when a
// person first ran a query, so stop here on the platforms we ship. macOS dev builds may go without it.
if (duckdbApiFound && hostBindingError && ["win32", "linux"].includes(process.platform) && process.env.YORAITO_ALLOW_NO_DUCKDB_BINDING !== "1") {
  throw new Error(`DuckDB is installed but its ${process.platform}-${process.arch} binding was not found (${hostBindingError instanceof Error ? hostBindingError.message : String(hostBindingError)}). Reinstall dependencies without --ignore-scripts, or set YORAITO_ALLOW_NO_DUCKDB_BINDING=1 to build without it.`);
}

try {
  const duckdbRoot = join(appRoot, "dist-finance-mcp", "node_modules", "@duckdb");
  const runtimeRoot = join(appRoot, "dist-finance-mcp", "duckdb-runtime", "node_modules", "@duckdb");
  rmSync(join(appRoot, "dist-finance-mcp", "duckdb-runtime"), { recursive: true, force: true });
  cpSync(duckdbRoot, runtimeRoot, { recursive: true, dereference: true });
  console.log(`copied ${duckdbRoot} -> ${runtimeRoot}`);
} catch (error) {
  console.warn("DuckDB runtime copy skipped", error?.message ?? error);
}
