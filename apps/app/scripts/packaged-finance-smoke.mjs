import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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
  const demoWorkspace = process.env.YORAITO_DEMO_WORKSPACE?.trim();
  let financeMcpProcess = "";
  if (demoWorkspace) {
    mkdirSync(demoWorkspace, { recursive: true });
    await window.evaluate(async (folderPath) => {
      const bridge = window.__OPENWORK_ELECTRON__;
      if (!bridge?.invokeDesktop) throw new Error("desktop bridge unavailable");
      const state = await bridge.invokeDesktop("workspaceBootstrap");
      if (!state.workspaces.some((workspace) => workspace.path === folderPath)) {
        await bridge.invokeDesktop("workspaceCreate", { folderPath, name: "Yoraito Demo", preset: "starter" });
      }
      await bridge.invokeDesktop("workspaceSetSelected", state.selectedWorkspaceId ?? "");
    }, demoWorkspace);
    await window.reload();
    await window.waitForTimeout(15_000);
    const processes = execFileSync("ps", ["ax", "-o", "command="], { encoding: "utf8" });
    financeMcpProcess = processes.split("\n").find((line) => line.trim().startsWith(executable) && line.includes("finance-mcp/server.mjs")) ?? "";
    if (!financeMcpProcess) throw new Error("finance MCP sidecar did not start after workspace creation");
  }
  const body = await window.locator("body").innerText();
  await window.screenshot({ path: "/tmp/yoraito-packaged.png", fullPage: true });
  console.log(JSON.stringify({
    ok: true,
    appPath,
    sidecar,
    sidecarExists: existsSync(sidecar),
    financeMcpStarted: Boolean(financeMcpProcess),
    financeMcpProcess: financeMcpProcess.slice(0, 500),
    title: await window.title(),
    url: window.url(),
    body: body.slice(0, 1_000),
  }, null, 2));
} finally {
  await app.close().catch(() => undefined);
}
