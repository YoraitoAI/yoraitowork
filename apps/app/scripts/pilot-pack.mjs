#!/usr/bin/env node
import { execSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const out = join(appRoot, "pilot-dist");
const zip = join(appRoot, "yoraito-pilot-v0.zip");

console.log("building the app…");
execSync("pnpm build", { cwd: appRoot, stdio: "inherit" });

rmSync(out, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(join(out, "app"), { recursive: true });
cpSync(join(appRoot, "dist"), join(out, "app"), { recursive: true });
if (existsSync(join(appRoot, "test-fixtures"))) {
  cpSync(join(appRoot, "test-fixtures"), join(out, "fixtures"), { recursive: true });
}

writeFileSync(join(out, "start.command"), `#!/bin/sh
cd "$(dirname "$0")/app" || exit 1
python3 -m http.server 8099 >/dev/null 2>&1 &
sleep 1
open "http://127.0.0.1:8099/pilot.html"
`);
chmodSync(join(out, "start.command"), 0o755);

writeFileSync(join(out, "start.cmd"), `@echo off
cd /d "%~dp0app"
start "" http://127.0.0.1:8099/pilot.html
python -m http.server 8099
`);

writeFileSync(join(out, "PILOT-README.md"), `# Yoraito pilot v0

Read-only pilot. No production writes.

1. Unzip.
2. macOS: double-click \`start.command\`. Windows: double-click \`start.cmd\`.
3. Open **Pilot** in the browser at http://127.0.0.1:8099/pilot.html.
4. Walk the five tasks, record a screen walkthrough if you choose, and export the pilot report.

The local model defaults to MLX at http://127.0.0.1:11500. No cloud fallback.
If the browser blocks screen recording, use notes and the sample walkthrough.

This bundle is a local web build, not a signed native installer. It is for controlled pilot use.
`);

execSync(`zip -qr "${zip}" .`, { cwd: out, stdio: "inherit" });
console.log(`pilot bundle: ${zip}`);
