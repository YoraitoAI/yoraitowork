// The Flows workbench in a browser. The desktop app reaches the workbench (flows, runs, approvals, journals,
// clients, connectors, schedules, folder watches) through its main process over IPC. In the web version of
// YoraitoWork the OpenWork server runs the same operations (packages/finance-workbench), and the `finance*` calls
// on `desktopBridge` come here and go over HTTP instead. The calls and their results are the same, so the pages
// that use them do not change.

type Connection = { baseUrl: string; token: string };

export class FinanceWebError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The server this browser is connected to and its token; shared with desktop-web-bridge.ts. */
export function webServerConnection(): Promise<Connection> {
  return connection();
}

async function connection(): Promise<Connection> {
  // Imported when first used: the connection module itself reads from the desktop bridge.
  const { resolveOpenworkConnection } = await import("@/react-app/shell/openwork-connection");
  const resolved = await resolveOpenworkConnection();
  if (!resolved.normalizedBaseUrl || !resolved.resolvedToken) {
    throw new FinanceWebError("Not connected to a YoraitoWork server.", 0);
  }
  return { baseUrl: resolved.normalizedBaseUrl.replace(/\/+$/, ""), token: resolved.resolvedToken };
}

async function request<T>(path: string, init: { method?: string; body?: BodyInit; json?: unknown } = {}): Promise<T> {
  const { baseUrl, token } = await connection();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let body = init.body;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const response = await fetch(`${baseUrl}${path}`, { method: init.method ?? "GET", headers, body });
  const text = await response.text();
  const json = text ? JSON.parse(text) as Record<string, unknown> : null;
  if (!response.ok) {
    const message = typeof json?.message === "string" ? json.message : response.statusText || "Request failed";
    throw new FinanceWebError(message, response.status);
  }
  return json as T;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Bytes travel as base64 in JSON; turn them back into bytes as the desktop returns them. */
function fromWire(value: unknown): unknown {
  if (value && typeof value === "object" && (value as { encoding?: unknown }).encoding === "base64") {
    const { encoding: _encoding, data, ...rest } = value as { encoding: string; data: string };
    return { ...rest, data: base64ToBytes(data) };
  }
  return value;
}

const statusByServer = new Map<string, Promise<boolean>>();

/** Whether the server this browser is connected to offers the workbench. Asked once per server, then remembered. */
export async function financeWebAvailable(): Promise<boolean> {
  let key: string;
  try {
    const { baseUrl, token } = await connection();
    key = `${baseUrl} ${token}`;
  } catch {
    return false;
  }
  let status = statusByServer.get(key);
  if (!status) {
    status = request<{ enabled?: boolean }>("/finance/status")
      .then((result) => result?.enabled === true)
      .catch(() => {
        statusByServer.delete(key);
        return false;
      });
    statusByServer.set(key, status);
  }
  return status;
}

/** Ask the server again next time (tests, or after the server was restarted with other settings). */
export function forgetFinanceWebStatus(): void {
  statusByServer.clear();
}

export async function financeWebCommand(command: string, args: unknown[]): Promise<unknown> {
  const response = await request<{ result: unknown }>(`/finance/command/${encodeURIComponent(command)}`, { method: "POST", json: { args } });
  return fromWire(response.result);
}

export type FinanceFolderListing = {
  /** null: the starting points the server allows. */
  path: string | null;
  /** The folder above, or null when this is a starting point. */
  parent: string | null;
  folders: Array<{ name: string; path: string }>;
};

/** Folders on the server a person may pick, since a browser cannot hand the server a folder. */
export function financeWebFolders(path?: string | null): Promise<FinanceFolderListing> {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return request<FinanceFolderListing>(`/finance/folders${query}`);
}

/** A file picked in the browser: upload it to the server and return the path the flow should use. */
export async function financeWebUpload(file: File): Promise<string> {
  const response = await request<{ path: string }>(`/finance/upload?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    body: file,
  });
  return response.path;
}

function downloadBytes(name: string, data: Uint8Array | string, contentType: string): void {
  const blob = new Blob([typeof data === "string" ? data : data.slice()], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** "Show in folder" has no meaning in a browser: the file is downloaded instead. */
async function revealByDownload(path: string): Promise<{ ok: true; path: string; downloaded: true }> {
  const artifact = await financeWebCommand("financeArtifactRead", [path]) as { data: Uint8Array | string; contentType: string };
  const name = String(path).replace(/\\/g, "/").split("/").pop() || "download";
  downloadBytes(name, artifact.data, artifact.contentType);
  return { ok: true, path, downloaded: true };
}

/**
 * Connecting a provider by its sign-in page. A tab is opened straight away (a browser blocks one opened later),
 * pointed at the provider once the server has the address, and the result is awaited.
 */
const cancelledSignIns = new Set<string>();

async function connectWithSignIn(id: string): Promise<unknown> {
  cancelledSignIns.delete(id);
  const tab = window.open("about:blank", "_blank");
  try {
    const started = await request<{ attemptId: string; url: string }>(`/finance/oauth/${encodeURIComponent(id)}`, { method: "POST", json: {} });
    if (tab) {
      tab.opener = null;
      tab.location.href = started.url;
    }
    else window.open(started.url, "_blank", "noopener");
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (cancelledSignIns.delete(id)) throw new FinanceWebError("Sign-in cancelled.", 400);
      const state = await request<{ status: string; result: unknown; error: string | null }>(`/finance/oauth/${encodeURIComponent(started.attemptId)}`);
      if (state.status === "done") return state.result;
      if (state.status === "failed") throw new FinanceWebError(state.error ?? "Sign-in failed.", 400);
    }
    throw new FinanceWebError("Sign-in timed out.", 408);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/** Stop waiting here, and on the server when it is the one listening for the browser. */
async function cancelSignIn(id: string): Promise<unknown> {
  cancelledSignIns.add(id);
  return financeWebCommand("financeConnectorOAuthCancel", [id]);
}

/** One `desktopBridge.finance*` call, answered by the server. */
export function invokeFinanceWeb(command: string, args: unknown[]): Promise<unknown> {
  if (command === "financeFlowRevealArtifact") return revealByDownload(String(args[0] ?? ""));
  if (command === "financeConnectorOAuth") return connectWithSignIn(String(args[0] ?? ""));
  if (command === "financeConnectorOAuthCancel") return cancelSignIn(String(args[0] ?? ""));
  return financeWebCommand(command, args);
}
