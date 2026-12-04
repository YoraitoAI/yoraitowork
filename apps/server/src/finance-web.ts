import { readdir, realpath, stat } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { userInfo } from "node:os";
import { openworkServerDataDir } from "@openwork/paths";
// Types only: the workbench itself is loaded when the web version's Flows routes first need it. The desktop app runs
// this server too, without the web workbench in its package, so a top-level import stopped it from starting.
import type { FinanceWorkbench, FinanceSidecarSpec } from "@openwork/finance-workbench";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { builtinFinanceMcp } from "./builtin-finance-mcp.js";
import type { ServerConfig } from "./types.js";
import { isYoraitoBuild } from "./yoraito-local-only.js";

type Env = Record<string, string | undefined>;

/**
 * The Flows workbench for the web version of YoraitoWork. The desktop runs these operations in its main process and
 * the app reaches them over IPC; in a browser there is no main process, so the server runs the same operations
 * (packages/finance-workbench) and the app reaches them over HTTP (routes/finance.ts).
 *
 * Only `openwork-server web` turns it on (it sets YORAITO_WEB_WORKBENCH=1), and only for the YoraitoWork build with
 * a finance server it can find (YORAITO_FINANCE_MCP_SERVER), the condition under which the agent gets the finance
 * tools. The desktop also runs this server, but there the app's main process owns the workbench, its schedules and
 * its folder watches; running them here too would fire each schedule twice.
 */
export function financeWebAvailable(env: Env = process.env): boolean {
  return env.YORAITO_WEB_WORKBENCH === "1" && isYoraitoBuild(env) && builtinFinanceMcp(env) !== null;
}

/** <app data>/finance, as the desktop keeps it under its own user-data folder. YORAITO_FINANCE_DIR overrides. */
export function financeWebRoot(env: Env = process.env): string {
  const explicit = env.YORAITO_FINANCE_DIR?.trim();
  if (explicit) return explicit;
  const appData = env.OPENWORK_ELECTRON_USERDATA?.trim() || openworkServerDataDir({ env });
  return join(appData, "finance");
}

/** Folders the web app may read run outputs from: the finance folder, the workspaces, authorized folders and any listed in YORAITO_WEB_ARTIFACT_ROOTS. */
export function financeArtifactRoots(config: Pick<ServerConfig, "workspaces" | "authorizedRoots">, env: Env = process.env): string[] {
  const extra = (env.YORAITO_WEB_ARTIFACT_ROOTS ?? "").split(delimiter).map((value) => value.trim()).filter(Boolean);
  return [
    financeWebRoot(env),
    ...config.workspaces.map((workspace) => workspace.path),
    ...(config.authorizedRoots ?? []),
    ...extra,
  ].filter(Boolean);
}

/**
 * The address people reach this server at (YORAITO_WEB_PUBLIC_URL), when the operator set one. A provider's sign-in
 * page then returns to `<it>/finance/oauth-callback`, so a browser on another computer can connect a provider. It must
 * be https, or http on localhost; anything else is ignored and sign-in falls back to the server's loopback listener.
 */
export function financeWebPublicUrl(env: Env = process.env): string | null {
  const raw = env.YORAITO_WEB_PUBLIC_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function financeOAuthRedirectUri(env: Env = process.env): string | null {
  const base = financeWebPublicUrl(env);
  return base ? `${base}/finance/oauth-callback` : null;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export type FinanceFolderListing = {
  path: string | null;
  parent: string | null;
  folders: Array<{ name: string; path: string }>;
};

/**
 * Folders a person may pick in the web version. With no path, the starting points (the finance folder, workspaces,
 * authorized folders, YORAITO_WEB_ARTIFACT_ROOTS); with a path inside one of them, its sub-folders. A browser cannot
 * hand the server a folder, so this replaces the desktop's folder dialog. Nothing outside those folders is listed.
 */
export async function financeFolderList(
  config: Pick<ServerConfig, "workspaces" | "authorizedRoots">,
  target: string | null,
  env: Env = process.env,
): Promise<FinanceFolderListing> {
  const roots: string[] = [];
  for (const root of financeArtifactRoots(config, env)) {
    const real = await realpath(root).catch(() => null);
    if (real && (await stat(real).catch(() => null))?.isDirectory() && !roots.includes(real)) roots.push(real);
  }
  if (!target) {
    return { path: null, parent: null, folders: roots.map((root) => ({ name: root, path: root })) };
  }
  if (!isAbsolute(target)) throw new Error("A folder path must be absolute.");
  const real = await realpath(target).catch(() => null);
  if (!real) throw new Error("That folder does not exist.");
  const root = roots.find((candidate) => isInside(candidate, real));
  if (!root) throw new Error("That folder is outside the folders the web version may use.");
  const entries = await readdir(real, { withFileTypes: true });
  const folders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, path: join(real, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 500);
  const up = dirname(real);
  return { path: real, parent: real !== root && isInside(root, up) ? up : null, folders };
}

function sidecarSpec(env: Env): FinanceSidecarSpec {
  const builtin = builtinFinanceMcp(env);
  if (!builtin) throw new Error("The finance server is not configured (YORAITO_FINANCE_MCP_SERVER).");
  const command = builtin.config.command as string[];
  const environment = (builtin.config.environment ?? {}) as Record<string, string>;
  return { command: command[0], args: command.slice(1), env: { ...process.env, ...environment } };
}

/**
 * The largest reply a finance server call may send. A flow run's reply carries every step's rows: a 45-step month of
 * a big client's revenue working is about 20 MB, and the MCP SDK's 10 MB default closed the connection on it ("Connection
 * closed"). The desktop uses the same limit (apps/desktop/electron/finance-workbench.mjs).
 */
export const FINANCE_CALL_MAX_BYTES = 512 * 1024 * 1024;
/** How long one call may take. A month of a big client takes minutes; the SDK's default is 60 seconds. */
export const FINANCE_CALL_TIMEOUT_MS = 30 * 60_000;

/** One tool call on a finance server started for that call, as the desktop does (finance-workbench.mjs). */
export async function callFinanceTool(spec: FinanceSidecarSpec, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(spec.env)) if (typeof value === "string") env[key] = value;
  const transport = new StdioClientTransport({ command: spec.command, args: spec.args, env, stderr: "pipe", maxBufferSize: FINANCE_CALL_MAX_BYTES });
  // Read what the server writes to stderr: a pipe nobody reads fills up and stops the server. The end of it says why
  // a call failed.
  let said = "";
  transport.stderr?.on("data", (chunk) => { said = (said + String(chunk)).slice(-4000); });
  const client = new Client({ name: "yoraito-web-workbench", version: "1.0.0" });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: FINANCE_CALL_TIMEOUT_MS });
    const content = Array.isArray(result.content) ? result.content as Array<{ type: string; text?: string }> : [];
    if (result.isError) {
      throw new Error(content.map((entry) => (entry.type === "text" ? entry.text ?? "" : "")).join("\n") || `${tool} failed`);
    }
    const text = content.find((entry) => entry.type === "text")?.text ?? "null";
    return JSON.parse(text);
  } catch (error) {
    const tail = said.trim();
    if (!tail || !(error instanceof Error) || error.message.includes(tail)) throw error;
    throw new Error(`${error.message}\nThe finance server said: ${tail.slice(-1500)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

let instance: FinanceWorkbench | null = null;

export async function financeWorkbench(config: Pick<ServerConfig, "workspaces" | "authorizedRoots">, env: Env = process.env): Promise<FinanceWorkbench> {
  if (instance) return instance;
  const { createFinanceWorkbench, createKeyFileSecretBox } = await import("@openwork/finance-workbench");
  if (instance) return instance;
  const root = financeWebRoot(env);
  instance = createFinanceWorkbench({
    root,
    secrets: createKeyFileSecretBox({ keyBase64: env.YORAITO_WEB_SECRET_KEY, keyFile: join(root, "web-secret.key") }),
    secretsTag: ".web",
    sidecar: () => sidecarSpec(env),
    serverPath: env.YORAITO_FINANCE_MCP_SERVER?.trim(),
    callTool: callFinanceTool,
    username: () => userInfo().username,
    artifactRoots: () => financeArtifactRoots(config, env),
    notify: ({ title, body }) => console.log(`[yoraito] ${title}: ${body}`),
    env,
  });
  return instance;
}

/** Starts schedules and folder watches for the active client, as the desktop does at launch. */
export async function startFinanceWeb(config: Pick<ServerConfig, "workspaces" | "authorizedRoots">, env: Env = process.env): Promise<boolean> {
  if (!financeWebAvailable(env)) return false;
  await (await financeWorkbench(config, env)).startBackground();
  return true;
}

export function stopFinanceWeb(): void {
  instance?.stopBackground();
}

/** For tests: forget the instance so the next call reads the environment again. */
export function resetFinanceWebForTests(): void {
  instance?.stopBackground();
  instance = null;
}
