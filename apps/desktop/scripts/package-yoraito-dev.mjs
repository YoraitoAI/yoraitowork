#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(__dirname, "..");
const repoRoot = resolve(desktopRoot, "../..");
const appPath = join(desktopRoot, "dist-electron", "mac-arm64", "YoraitoWork.app");
let identity = process.env.YORAITO_SIGN_IDENTITY?.trim() || "";
if (!identity) {
  const available = spawnSync("security", ["find-identity", "-p", "codesigning", "-v"], { encoding: "utf8" }).stdout ?? "";
  identity = /"([^"]*Apple Development:[^"]*)"/.exec(available)?.[1] ?? "-";
}
const skipBuild = process.env.YORAITO_DEV_SKIP_BUILD === "1";
const noLaunch = process.env.YORAITO_DEV_NO_LAUNCH === "1";
const userData = process.env.YORAITO_DEV_USERDATA?.trim() || join(desktopRoot, "dist-electron", "dev-userdata");

if (process.platform !== "darwin") {
  console.error("This local signing helper supports macOS only.");
  process.exit(1);
}

function run(command, args, cwd = desktopRoot, env = process.env) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!skipBuild) {
  run(process.execPath, [join(repoRoot, "scripts/check-no-ee.mjs")], repoRoot);
  run("pnpm", ["run", "build:electron:yoraito"], desktopRoot);
  run("pnpm", ["exec", "electron-builder", "--config", "electron-builder.yoraito.yml", "--dir"], desktopRoot, {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
  });
}

if (!existsSync(appPath)) {
  console.error(`Missing app bundle: ${appPath}\nRun without YORAITO_DEV_SKIP_BUILD=1 first.`);
  process.exit(1);
}

if (identity !== "-") {
  const available = spawnSync("security", ["find-identity", "-p", "codesigning", "-v"], { encoding: "utf8" }).stdout ?? "";
  if (!available.includes(identity)) {
    console.warn(`[yoraito-dev] signing identity not found; falling back to ad-hoc: ${identity}`);
    identity = "-";
  }
}
console.log(`[yoraito-dev] signing with ${identity === "-" ? "ad-hoc identity" : identity}`);
run("codesign", ["--force", "--deep", "--sign", identity, appPath]);
run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
console.log("[yoraito-dev] signature verified");

if (!noLaunch) {
  mkdirSync(userData, { recursive: true });
  const executable = join(appPath, "Contents", "MacOS", "YoraitoWork");
  const child = spawn(executable, [], {
    env: { ...process.env, OPENWORK_ELECTRON_USERDATA: userData },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  console.log(`[yoraito-dev] launched ${executable}`);
  console.log(`[yoraito-dev] user data: ${userData}`);
}

console.log(JSON.stringify({ ok: true, appPath, identity, userData, launched: !noLaunch }, null, 2));
