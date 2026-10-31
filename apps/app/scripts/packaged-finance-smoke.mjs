import { existsSync } from "node:fs";
import { join } from "node:path";
import { _electron as electron } from "@playwright/test";

const appPath = process.env.YORAITO_APP_PATH?.trim();
if (!appPath) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: "Set YORAITO_APP_PATH to a built .app bundle." }, null, 2));
  process.exit(0);
}
const executable = process.env.YORAITO_APP_EXECUTABLE?.trim()
  || join(appPath, "Contents", "MacOS", "YoraitoWork");
if (!existsSync(executable)) throw new Error(`Electron executable not found: ${executable}`);
const resources = join(appPath, "Contents", "Resources");
const sidecar = join(resources, "finance-mcp", "server.mjs");
const userData = process.env.YORAITO_USER_DATA ?? "/tmp/yoraito-packaged-userdata";
const app = await electron.launch({
  executablePath: executable,
  env: {
    ...process.env,
    OPENWORK_ELECTRON_APP_IDENTIFIER: "com.yoraito.work",
    OPENWORK_ELECTRON_USERDATA: userData,
  },
  timeout: 120_000,
});
try {
  const window = await app.firstWindow({ timeout: 120_000 });
  await window.waitForTimeout(8_000);
  const body = await window.locator("body").innerText();
  await window.screenshot({ path: "/tmp/yoraito-packaged.png", fullPage: true });
  console.log(JSON.stringify({
    ok: true,
    appPath,
    sidecar,
    sidecarExists: existsSync(sidecar),
    title: await window.title(),
    url: window.url(),
    body: body.slice(0, 1_000),
  }, null, 2));
} finally {
  await app.close().catch(() => undefined);
}
