import { mkdirSync } from "node:fs";
import path from "node:path";
import { createBrowserDemonstration } from "@openwork/computer-use/browser-demonstration";
import { publicDestination } from "@openwork/computer-use/chromium";
import { financeClientEnv } from "./finance-client-context.mjs";

let recorder = null;

async function demoPath() {
  return (await financeClientEnv()).YORAITO_BROWSER_DEMO_FILE;
}

function cdpEndpoint() {
  const port = Number.parseInt(process.env.OPENWORK_ELECTRON_REMOTE_DEBUG_PORT ?? "", 10);
  if (!Number.isFinite(port) || port <= 0) throw new Error("The browser debugging endpoint is unavailable. Restart YoraitoWork.");
  return `http://127.0.0.1:${port}`;
}

async function allowedDestination(value) {
  if (value === "about:blank") return true;
  if (process.env.YORAITO_BROWSER_DEMO_ALLOW_ALL === "1") return true;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (["localhost", "127.0.0.1", "::1"].includes(url.hostname) || url.hostname.endsWith(".localhost")) return true;
  } catch { return false; }
  return publicDestination(value);
}

async function getRecorder() {
  if (!recorder) {
    const target = await demoPath();
    mkdirSync(path.dirname(target), { recursive: true });
    recorder = createBrowserDemonstration({ path: target, endpoint: cdpEndpoint(), allowed: allowedDestination });
  }
  return recorder;
}

export async function financeBrowserDemo(command) {
  return (await getRecorder()).command("yoraito-workbench", command);
}

export async function closeFinanceBrowserDemo() {
  if (!recorder) return;
  await recorder.close();
  recorder = null;
}
