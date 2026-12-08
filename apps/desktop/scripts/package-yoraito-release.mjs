#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(__dirname, "..");
const repoRoot = resolve(desktopRoot, "../..");
const output = resolve(process.env.YORAITO_RELEASE_DIR || join(desktopRoot, "dist-electron", "release"));
const appPath = join(desktopRoot, "dist-electron", "mac-arm64", "YoraitoWork.app");
const version = JSON.parse(readFileSync(join(desktopRoot, "package.json"), "utf8")).version;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: desktopRoot, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with ${result.signal || result.status}`);
}
function quiet(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: desktopRoot, encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed`);
  return String(result.stdout ?? "").trim();
}
function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}
function signApp(identity) {
  if (identity === "-") run("codesign", ["--force", "--deep", "--sign", "-", appPath]);
  else run("codesign", ["--force", "--deep", "--options", "runtime", "--entitlements", join(desktopRoot, "build/entitlements.mac.plist"), "--sign", identity, appPath]);
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
}
function makeDmg(target) {
  const staging = mkdtempSync(join(tmpdir(), "yoraito-dmg-"));
  try {
    cpSync(appPath, join(staging, basename(appPath)), { recursive: true, verbatimSymlinks: true });
    symlinkSync("/Applications", join(staging, "Applications"));
    run("hdiutil", ["create", "-volname", "YoraitoWork", "-srcfolder", staging, "-ov", "-format", "UDZO", target]);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
function makeZip(target) {
  run("ditto", ["-c", "-k", "--keepParent", appPath, target]);
}

if (process.platform !== "darwin") throw new Error("Yoraito release packaging runs on macOS only.");
if (!existsSync(appPath)) throw new Error("Build the app first with package:yoraito:dir.");

const requestedIdentity = process.env.YORAITO_RELEASE_IDENTITY?.trim() || process.env.YORAITO_SIGN_IDENTITY?.trim() || "-";
const identity = requestedIdentity === "-" ? "-" : requestedIdentity;
const notarize = process.env.MACOS_NOTARIZE === "true";
const requireNotarized = process.env.YORAITO_REQUIRE_NOTARIZED === "1";
if (notarize && identity === "-") throw new Error("Notarization requires a Developer ID signing identity, not ad-hoc signing.");

mkdirSync(output, { recursive: true });
for (const name of ["YoraitoWork.dmg", "YoraitoWork.zip", "latest-mac.yml", "release.json", "release-mac-arm64.json"]) rmSync(join(output, name), { force: true });

signApp(identity);
if (notarize) {
  const keyPath = process.env.APPLE_API_KEY_PATH;
  const keyId = process.env.APPLE_API_KEY;
  const issuer = process.env.APPLE_API_ISSUER;
  if (!keyPath || !keyId || !issuer) throw new Error("APPLE_API_KEY_PATH, APPLE_API_KEY, and APPLE_API_ISSUER are required for notarization.");
  const zip = join(output, "YoraitoWork-notary.zip");
  makeZip(zip);
  try {
    run("xcrun", ["notarytool", "submit", zip, "--wait", "--key", keyPath, "--key-id", keyId, "--issuer", issuer]);
    run("xcrun", ["stapler", "staple", appPath]);
    run("xcrun", ["stapler", "validate", appPath]);
  } finally { rmSync(zip, { force: true }); }
}

const dmg = join(output, "YoraitoWork.dmg");
const zip = join(output, "YoraitoWork.zip");
makeDmg(dmg);
makeZip(zip);
run("hdiutil", ["verify", dmg]);
if (notarize) {
  run("codesign", ["--force", "--sign", identity, dmg]);
  run("spctl", ["--assess", "--type", "open", "--verbose=2", dmg]);
} else if (requireNotarized) {
  throw new Error("The release is ad-hoc signed; notarization is required before distribution.");
}

const dmgHash = sha256(dmg);
const zipHash = sha256(zip);
writeFileSync(`${dmg}.sha256`, `${dmgHash} *${basename(dmg)}\n`);
writeFileSync(`${zip}.sha256`, `${zipHash} *${basename(zip)}\n`);
const release = {
  product: "YoraitoWork",
  version,
  arch: process.arch,
  signed: identity !== "-",
  notarized: notarize,
  identity: identity === "-" ? "ad-hoc" : identity,
  dmg: { path: dmg, sha256: dmgHash, bytes: readFileSync(dmg).byteLength },
  zip: { path: zip, sha256: zipHash, bytes: readFileSync(zip).byteLength },
  createdAt: new Date().toISOString(),
};
writeFileSync(join(output, "release-mac-arm64.json"), `${JSON.stringify(release, null, 2)}\n`);
writeFileSync(join(output, "latest-mac.yml"), [
  `version: ${version}`,
  "files:",
  `  - url: ${basename(zip)}`,
  `    sha512: ${createHash("sha512").update(readFileSync(zip)).digest("base64")}`,
  `    size: ${readFileSync(zip).byteLength}`,
  `path: ${basename(zip)}`,
  `sha512: ${createHash("sha512").update(readFileSync(zip)).digest("base64")}`,
  `releaseDate: ${release.createdAt}`,
  "",
].join("\n"));
console.log(JSON.stringify({ ok: true, ...release }, null, 2));
