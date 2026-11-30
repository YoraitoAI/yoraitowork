// `desktopBridge` without Electron: the web version of YoraitoWork. The desktop app answers these calls in its main
// process over IPC. In a browser each call is answered here instead:
//
// 1. in the browser, when the browser can do it (notifications, joining a path, downloads in place of "open" and
//    "show in folder");
// 2. by the Flows workbench routes, for `finance*` calls (finance-web-bridge.ts);
// 3. by the server, POST /desktop/command/<name> (apps/server/src/routes/desktop-web.ts), which answers the commands
//    it owns (skills, OpenCode config, build info) and says `not_available` for the rest.
//
// A `not_available` answer throws DesktopUnavailableError. Pages hide what needs the desktop app through
// platform capabilities (platform-capabilities.ts), so that error means a page asked for something it should not.

import type { DesktopNotificationInput, DesktopNotificationResult } from "@openwork/types/desktop-ipc";

import { FinanceWebError, invokeFinanceWeb, webServerConnection } from "./finance-web-bridge";

export class DesktopUnavailableError extends Error {
  readonly code = "not_available";
  constructor(readonly command: string) {
    // Keeps the desktop's wording at the front: callers and tests have long matched on it.
    super(`Electron desktop helper is unavailable: ${command} (the web version of YoraitoWork does not offer it)`);
    this.name = "DesktopUnavailableError";
  }
}

async function showWebNotification(input: DesktopNotificationInput): Promise<DesktopNotificationResult> {
  if (typeof window === "undefined" || !("Notification" in window)) return { ok: false, reason: "unsupported" };
  const permission = Notification.permission === "default"
    ? await Notification.requestPermission().catch(() => "denied" as NotificationPermission)
    : Notification.permission;
  if (permission !== "granted") return { ok: false, reason: "permission-denied" };
  const notification = new Notification(input.title, { body: input.body ?? "", silent: input.silent === true });
  notification.onclick = () => {
    window.focus();
    if (input.href) {
      window.history.pushState(null, "", input.href);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    notification.close();
  };
  return { ok: true };
}

/** The server's paths, joined as the server would (it may run on Windows while the browser does not). */
export function joinServerPath(parts: string[]): string {
  const pieces = parts.map((part) => String(part ?? "")).filter(Boolean);
  if (pieces.length === 0) return "";
  const windows = pieces.some((part) => /^[A-Za-z]:[\\/]/.test(part) || part.includes("\\"));
  const separator = windows ? "\\" : "/";
  return pieces
    .map((part, index) => {
      const trimmed = index === 0 ? part.replace(/[\\/]+$/, "") : part.replace(/^[\\/]+|[\\/]+$/g, "");
      return windows ? trimmed.replace(/\//g, "\\") : trimmed;
    })
    .filter((part, index) => part || index === 0)
    .join(separator) || separator;
}

/** "Open" and "Show in folder" for a file on the server: the browser downloads it. */
export async function downloadServerFile(path: string): Promise<void> {
  const { baseUrl, token } = await webServerConnection();
  const response = await fetch(`${baseUrl}/desktop/file?path=${encodeURIComponent(path)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const answer = await response.json().catch(() => null) as { message?: string } | null;
    throw new FinanceWebError(answer?.message ?? `Could not download this file (${response.status}).`, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = path.replace(/\\/g, "/").split("/").pop() || "download";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const IN_BROWSER: Record<string, (...args: unknown[]) => Promise<unknown>> = {
  desktopNotificationShow: (input) => showWebNotification((input ?? { title: "" }) as DesktopNotificationInput),
  __joinPath: async (...parts) => joinServerPath(parts as string[]),
  // The desktop returns "" when it opened the path, or an error message.
  __openPath: async (target) => { await downloadServerFile(String(target ?? "")); return ""; },
  __revealItemInDir: async (target) => { await downloadServerFile(String(target ?? "")); return ""; },
  // false: the page zooms its own text (font-zoom.ts), as it does when the desktop cannot.
  __setZoomFactor: async () => false,
};

/** Calls the server answers with not_available, remembered so a page that polls one does not ask each time. */
const unavailable = new Set<string>();

async function serverCommand(command: string, args: unknown[]): Promise<unknown> {
  if (unavailable.has(command)) throw new DesktopUnavailableError(command);
  const { baseUrl, token } = await webServerConnection();
  const response = await fetch(`${baseUrl}/desktop/command/${encodeURIComponent(command)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ args }),
  });
  const raw = await response.text();
  const answer = raw ? JSON.parse(raw) as { result?: unknown; code?: string; message?: string } : null;
  // 404 not_found: a server from before /desktop/command existed.
  if (response.status === 501 || (response.status === 404 && answer?.code === "not_found")) {
    unavailable.add(command);
    throw new DesktopUnavailableError(command);
  }
  if (!response.ok) throw new FinanceWebError(answer?.message ?? response.statusText ?? "Request failed", response.status);
  return answer?.result ?? null;
}

/** One `desktopBridge` call in a browser. */
export function invokeDesktopWeb(command: string, args: unknown[]): Promise<unknown> {
  if (command.startsWith("finance")) return invokeFinanceWeb(command, args);
  const local = Object.hasOwn(IN_BROWSER, command) ? IN_BROWSER[command] : undefined;
  if (local) return local(...args);
  return serverCommand(command, args);
}

/** Ask the server again (tests, or after it was restarted with other settings). */
export function forgetUnavailableDesktopCommands(): void {
  unavailable.clear();
}
