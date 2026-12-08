#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, cpSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(__dirname, "..");
const repoRoot = resolve(desktopRoot, "../..");
const appRoot = resolve(repoRoot, "apps/app");
const target = "x86_64-pc-windows-msvc";
const output = resolve(process.env.YORAITO_WINDOWS_OUTPUT || join(desktopRoot, "dist-electron", "windows"));
const version = JSON.parse(readFileSync(join(desktopRoot, "package.json"), "utf8")).version;
const isWindows = process.platform === "win32";
const allowCross = process.env.YORAITO_ALLOW_CROSS_WINDOWS === "1";
const duckdbVersion = process.env.YORAITO_DUCKDB_VERSION || "2.0.0-r.1";
const duckdbPackage = "@duckdb/node-bindings-win32-x64";
const nodePtyVersion = process.env.YORAITO_NODE_PTY_VERSION || "1.2.0-beta.12";

if (!isWindows && !allowCross) {
  console.error("Windows packaging must run on Windows. Set YORAITO_ALLOW_CROSS_WINDOWS=1 to attempt a cross-built zip.");
  process.exit(2);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: desktopRoot,
    stdio: "inherit",
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(command),
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with ${result.signal || result.status}`);
}

function downloadPackage(name, version, destination) {
  if (existsSync(destination) && readdirSync(destination).length) return destination;
  const archive = mkdtempSync(join(tmpdir(), "yoraito-npm-win-"));
  try {
    const unscoped = name.split("/").pop();
    const encoded = name.replace("/", "%2F");
    const tarball = `https://registry.npmjs.org/${encoded}/-/${unscoped}-${version}.tgz`;
    const file = join(archive, "package.tgz");
    run("curl", ["--fail", "--silent", "--show-error", "--location", "--output", file, tarball]);
    run("tar", process.platform === "win32" ? ["--force-local", "-xzf", file, "-C", archive] : ["-xzf", file, "-C", archive]);
    rmSync(destination, { recursive: true, force: true });
    cpSync(join(archive, "package"), destination, { recursive: true, dereference: true });
    return destination;
  } finally { rmSync(archive, { recursive: true, force: true }); }
}

function downloadWindowsDuckdb() {
  const bindingDir = join(appRoot, "dist-finance-mcp", "node_modules", "@duckdb", "node-bindings-win32-x64");
  if (existsSync(join(bindingDir, "duckdb.node"))) return bindingDir;
  downloadPackage(duckdbPackage, duckdbVersion, bindingDir);
  if (!existsSync(join(bindingDir, "duckdb.node"))) throw new Error("Downloaded DuckDB Windows package has no duckdb.node.");
  return bindingDir;
}

function stageWindowsDuckdb() {
  const bindingDir = downloadWindowsDuckdb();
  if (!existsSync(join(bindingDir, "duckdb.node"))) {
    throw new Error(`${duckdbPackage} is missing duckdb.node. Install it on Windows or allow cross-build download.`);
  }
  const runtimeDir = join(desktopRoot, "resources", "finance-mcp", "duckdb-runtime", "node_modules", "@duckdb");
  mkdirSync(runtimeDir, { recursive: true });
  cpSync(bindingDir, join(runtimeDir, "node-bindings-win32-x64"), { recursive: true, dereference: true });
  const staged = join(desktopRoot, "resources", "finance-mcp", "duckdb-runtime", "node_modules", "@duckdb", "node-bindings-win32-x64", "duckdb.node");
  if (!existsSync(staged)) throw new Error("Windows DuckDB binding was not staged into finance-mcp.");
}

/**
 * The Tally connector (yoraito-core's yoraito-tally-mcp, built as a standalone program) ships beside the app so a
 * normal install can connect to TallyPrime without environment variables. YORAITO_TALLY_CONNECTOR_DIR names the
 * folder that holds yoraito-tally-mcp.exe and everything it needs. Without it the installer is built with no connector
 * (loudly), or the build stops when YORAITO_REQUIRE_TALLY_CONNECTOR=1, which a release build should set.
 */
function stageTallyConnector() {
  const staged = join(desktopRoot, "resources", "tally-connector");
  rmSync(staged, { recursive: true, force: true });
  mkdirSync(staged, { recursive: true });
  const source = process.env.YORAITO_TALLY_CONNECTOR_DIR?.trim();
  const program = source ? join(source, "yoraito-tally-mcp.exe") : "";
  if (source && existsSync(program)) {
    cpSync(source, staged, { recursive: true, dereference: true });
    console.log(`Tally connector staged from ${source}`);
    return;
  }
  const reason = source ? `${program} does not exist` : "YORAITO_TALLY_CONNECTOR_DIR is not set";
  if (process.env.YORAITO_REQUIRE_TALLY_CONNECTOR === "1") throw new Error(`No Tally connector to ship: ${reason}.`);
  writeFileSync(join(staged, "README.txt"), "This build has no Tally connector. Build it from yoraito-core and set YORAITO_TALLY_CONNECTOR_DIR."+String.fromCharCode(10));
  console.warn(`WARNING: this installer has no Tally connector (${reason}). TallyPrime will not connect without one on the PATH.`);
}

run(process.execPath, [resolve(repoRoot, "scripts/check-no-ee.mjs")], { cwd: repoRoot });
run(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["--filter", "@openwork/desktop", "build:electron:yoraito"], {
  cwd: repoRoot,
  env: { ...process.env, TARGET: target },
});
stageWindowsDuckdb();
stageTallyConnector();

mkdirSync(output, { recursive: true });
const builderTarget = isWindows ? "nsis" : "zip";
let packaged = false;
for (let attempt = 1; attempt <= 3; attempt += 1) {
  const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", [
    "exec", "electron-builder",
    "--config", "electron-builder.yoraito.yml",
    "--win", builderTarget,
    "--x64",
    "--publish", "never",
    // electron-builder runs through a shell on Windows, so a folder with spaces (the default output is under the
    // checkout) has to be quoted or it arrives as several arguments.
    process.platform === "win32" ? `--config.directories.output="${output}"` : `--config.directories.output=${output}`,
  ], {
    cwd: desktopRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
  });
  if (result.status === 0) { packaged = true; break; }
  if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 5_000));
}
if (!packaged) throw new Error("electron-builder failed after 3 attempts.");

const unpacked = join(output, "win-unpacked");
if (!isWindows && existsSync(unpacked)) {
  const nodePtyRoot = join(unpacked, "resources", "app.asar.unpacked", "node_modules", "@lydell", "node-pty-win32-x64");
  downloadPackage("@lydell/node-pty-win32-x64", nodePtyVersion, nodePtyRoot);
  const zipName = readdirSync(output).find((name) => name.endsWith(".zip"));
  if (zipName) {
    rmSync(join(output, zipName), { force: true });
    run("zip", ["-qry", join(output, zipName), "."], { cwd: unpacked });
  }
}
const duckdbInPackage = join(unpacked, "resources", "finance-mcp", "duckdb-runtime", "node_modules", "@duckdb", "node-bindings-win32-x64", "duckdb.node");
if (existsSync(unpacked) && !existsSync(duckdbInPackage)) throw new Error("Packaged Windows app is missing the DuckDB Windows binding.");
const artifacts = readdirSync(output)
  .filter((name) => /\.(?:exe|zip)$/i.test(name))
  .map((name) => {
    const path = join(output, name);
    const bytes = readFileSync(path);
    return { path, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
const release = {
  product: "YoraitoWork",
  version,
  platform: "windows",
  arch: "x64",
  target: builderTarget,
  signed: false,
  cross: !isWindows,
  helpers: existsSync(join(unpacked, "resources", "helpers")) ? "present" : "missing-in-cross-build",
  nodePty: existsSync(join(unpacked, "resources", "app.asar.unpacked", "node_modules", "@lydell", "node-pty-win32-x64")) ? "present" : "missing-in-cross-build",
  duckdb: existsSync(duckdbInPackage),
  artifacts,
  createdAt: new Date().toISOString(),
};
writeFileSync(join(output, "release-windows-x64.json"), `${JSON.stringify(release, null, 2)}\n`);
console.log(JSON.stringify({ ok: true, ...release }, null, 2));
