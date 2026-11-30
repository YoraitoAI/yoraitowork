#!/usr/bin/env node
// The web version of YoraitoWork: `pnpm yoraito:web [--port 8787] [--workspace <folder>] [--open]`.
//
// It runs `openwork-server web` (the app and its API from one process) as the YoraitoWork build:
//   - its own data folder (YORAITO_WEB_HOME, default ~/.yoraitowork-web), as the desktop keeps its own, so the
//     server's isolation check passes and nothing is shared with OpenWork or the desktop app;
//   - the finance server for the agent's finance tools and for the Flows workbench, which the server runs in place of
//     the desktop's main process (packages/finance-workbench, apps/server/src/routes/finance.ts);
//   - the browser build of the app made with VITE_OPENWORK_DISTRIBUTION=yoraito.
// Any other argument is passed to openwork-server.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClientRegistry } from "../packages/finance-workbench/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
const home = path.resolve(env.YORAITO_WEB_HOME?.trim() || path.join(os.homedir(), ".yoraitowork-web"));

function setDefault(key, value) {
  if (!env[key]?.trim()) env[key] = value;
}

// The YoraitoWork build, with every state path inside its own folder (apps/server/src/yoraito-isolation-guard.ts).
env.OPENWORK_DESKTOP_DISTRIBUTION = "yoraito";
// No OpenWork hosted model (inference.openworklabs.com): prompts, and the client files in them, stay with the
// providers the firm sets up. The desktop build turns it off the same way (apps/desktop/electron/yoraito-isolation.mjs).
env.OPENWORK_DISABLE_FREE_INFERENCE = "1";
env.OPENWORK_DISABLE_HOSTED_MODELS = "1";
// The rest of the desktop's local-only runtime (yoraito-isolation.mjs): no hosted model catalog, session sharing,
// engine auto-update or downloads.
for (const key of ["OPENCODE_DISABLE_MODELS_FETCH", "OPENCODE_DISABLE_SHARE", "OPENCODE_DISABLE_AUTOUPDATE", "OPENCODE_DISABLE_LSP_DOWNLOAD"]) {
  env[key] = "1";
}
setDefault("OPENWORK_ELECTRON_USERDATA", home);
const root = env.OPENWORK_ELECTRON_USERDATA;
setDefault("OPENWORK_SERVER_CONFIG", path.join(root, "openwork", "config", "server.json"));
setDefault("OPENWORK_ENV_STORE", path.join(root, "openwork", "config", "env.json"));
setDefault("OPENWORK_TOKEN_STORE", path.join(root, "openwork", "config", "tokens.json"));
setDefault("OPENWORK_RUNTIME_DB", path.join(root, "openwork", "config", "runtime.sqlite"));
setDefault("OPENWORK_DATA_DIR", path.join(root, "openwork", "data"));
setDefault("OPENCODE_CONFIG_DIR", path.join(root, "opencode", "config"));
setDefault("OPENCODE_DB", path.join(root, "opencode", "data", "opencode.db"));
setDefault("XDG_CONFIG_HOME", path.join(root, "xdg", "config"));
// OpenCode keeps provider keys in <XDG_DATA_HOME>/opencode/auth.json. Without its own data folder it read the server
// account's ~/.local/share/opencode/auth.json and offered that person's own provider keys to everyone.
setDefault("XDG_DATA_HOME", path.join(root, "xdg", "data"));
setDefault("XDG_CACHE_HOME", path.join(root, "xdg", "cache"));
setDefault("XDG_STATE_HOME", path.join(root, "xdg", "state"));
for (const dir of [path.dirname(env.OPENWORK_SERVER_CONFIG), env.OPENWORK_DATA_DIR, env.OPENCODE_CONFIG_DIR, path.dirname(env.OPENCODE_DB), env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_CACHE_HOME, env.XDG_STATE_HOME]) {
  mkdirSync(dir, { recursive: true });
}

// The browser build of the app.
const webRoot = env.OPENWORK_WEB_ROOT?.trim() || path.join(repoRoot, "apps", "app", "dist-yoraito-web");
if (!existsSync(path.join(webRoot, "index.html"))) {
  console.error(`The YoraitoWork web app is not built (${webRoot}). Build it once with:\n  pnpm --filter @openwork/app build:yoraito-web`);
  process.exit(1);
}
env.OPENWORK_WEB_ROOT = webRoot;

// The engine: the one the desktop build prepared in a checkout, if there is one; otherwise the server downloads it.
if (!env.OPENWORK_OPENCODE_BIN?.trim()) {
  const sidecar = path.join(repoRoot, "apps", "desktop", "resources", "sidecars", process.platform === "win32" ? "opencode.exe" : "opencode");
  if (existsSync(sidecar)) env.OPENWORK_OPENCODE_BIN = sidecar;
}

// The finance server: the built one (Node, with its DuckDB runtime beside it), else the source with Bun.
if (!env.YORAITO_FINANCE_MCP_SERVER?.trim()) {
  const built = path.join(repoRoot, "apps", "app", "dist-finance-mcp", "server.mjs");
  const source = path.join(repoRoot, "apps", "app", "src", "finance", "mcp", "server.ts");
  if (existsSync(built)) {
    env.YORAITO_FINANCE_MCP_SERVER = built;
    setDefault("YORAITO_FINANCE_MCP_COMMAND", JSON.stringify([process.execPath, built]));
  } else {
    env.YORAITO_FINANCE_MCP_SERVER = source;
    env.YORAITO_FINANCE_MCP_RUNTIME = "bun";
  }
}

// Where flows, runs, approvals and data live: the active client's folder, as in the desktop (runtime.mjs).
const finance = path.join(root, "finance");
setDefault("YORAITO_FINANCE_DIR", finance);
// Make the active client's folder link now, before the agent's finance server can create a plain folder there.
await createClientRegistry(finance).list();
const active = (...parts) => path.join(finance, "active", ...parts);
const FOLDERS = {
  YORAITO_FLOW_DIR: "flows",
  YORAITO_RUN_DIR: "runs",
  YORAITO_RUN_STATE_DIR: "run-states",
  YORAITO_APPROVAL_DIR: "approvals",
  YORAITO_JOURNAL_APPROVAL_DIR: "journal-approvals",
  YORAITO_REPLAY_DIR: "replay",
  YORAITO_DRAFT_DIR: "drafts",
  YORAITO_SOURCE_DIR: "sources",
  YORAITO_SOURCE_WATCH_DIR: "source-watches",
  YORAITO_SOURCE_CACHE_DIR: "source-cache",
  YORAITO_OCR_CACHE_DIR: "ocr-cache",
  YORAITO_DECISION_DIR: "decisions",
  YORAITO_SCHEDULE_DIR: "schedules",
  YORAITO_DATA_DIR: "data",
};
for (const [key, folder] of Object.entries(FOLDERS)) setDefault(key, active(folder));
setDefault("YORAITO_LEDGER_PATH", active("ledger.jsonl"));

// Who is acting: the server's account with its roles from the Flows page, as the desktop's local actor.
const account = os.userInfo().username;
let roles = ["admin", "preparer", "reviewer", "auditor"];
try {
  const actors = JSON.parse(readFileSync(path.join(finance, "actors.json"), "utf8"));
  const mine = Array.isArray(actors) ? actors.find((actor) => actor?.name === account) : null;
  if (Array.isArray(mine?.roles)) roles = mine.roles;
} catch { /* no actors file yet: every role, as the app starts out */ }
setDefault("YORAITO_ACTOR_ID", account);
setDefault("YORAITO_ACTOR_NAME", account);
setDefault("YORAITO_ACTOR_ROLES", roles.join(","));

const args = process.argv.slice(2).filter((value, index) => !(index === 0 && value === "--"));
if (!args.includes("--workspace")) args.push("--workspace", process.cwd());
const bun = resolveBun();
if (!bun) {
  console.error("Bun is needed to run the server from source: https://bun.sh");
  process.exit(1);
}
console.log(`YoraitoWork web: data in ${root}`);
const child = spawn(bun, ["--conditions=development", path.join(repoRoot, "apps", "server", "src", "cli.ts"), "web", ...args], {
  cwd: repoRoot,
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));

/** Bun's executable. On Windows an npm install puts a bun.cmd shim on PATH, which spawn cannot run without a shell. */
function resolveBun() {
  const found = spawnSync(process.platform === "win32" ? "where" : "which", ["bun"], { encoding: "utf8" });
  if (found.status !== 0) return null;
  const candidates = found.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (process.platform !== "win32") return candidates[0] ?? null;
  const exe = candidates.find((candidate) => candidate.toLowerCase().endsWith(".exe"));
  if (exe) return exe;
  for (const candidate of candidates) {
    const shimmed = path.join(path.dirname(candidate), "node_modules", "bun", "bin", "bun.exe");
    if (existsSync(shimmed)) return shimmed;
  }
  return null;
}
