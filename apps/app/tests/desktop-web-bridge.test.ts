import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

// The web version reaches the server the app is connected to; here that is a fixed address and token.
mock.module("../src/react-app/shell/openwork-connection", () => ({
  resolveOpenworkConnection: async () => ({
    normalizedBaseUrl: "http://yoraito.test:8787",
    resolvedToken: "client-token",
    resolvedHostToken: "",
    hostInfo: null,
    source: "same-origin",
  }),
}));

const { desktopBridge, getDesktopHomeDir, joinDesktopPath, revealDesktopItemInDir } = await import("../src/app/lib/desktop");
const { DesktopUnavailableError, forgetUnavailableDesktopCommands, joinServerPath } = await import("../src/app/lib/desktop-web-bridge");

type Call = { url: string; method: string; auth: string | null; body: unknown };
const realFetch = globalThis.fetch;

function serve(answer: (path: string, body: unknown) => Response) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), body });
    return answer(url.replace("http://yoraito.test:8787", ""), body);
  }) as typeof fetch;
  return calls;
}

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://yoraito.test:8787/" });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetUnavailableDesktopCommands();
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

describe("web version: desktop calls without Electron", () => {
  test("a command the server owns is a POST to /desktop/command with the client token and its arguments", async () => {
    const calls = serve(() => Response.json({ result: { path: "C:\\Clients\\opencode.jsonc", exists: true, content: "{}" } }));
    const config = await desktopBridge.readOpencodeConfig("project", "C:\\Clients");
    expect(config).toEqual({ path: "C:\\Clients\\opencode.jsonc", exists: true, content: "{}" });
    expect(calls).toEqual([{
      url: "http://yoraito.test:8787/desktop/command/readOpencodeConfig",
      method: "POST",
      auth: "Bearer client-token",
      body: { args: ["project", "C:\\Clients"] },
    }]);
  });

  test("a command that needs the desktop app throws not_available, and is not asked for again", async () => {
    const calls = serve(() => Response.json({ code: "not_available", command: "computerSnapshot" }, { status: 501 }));
    const first = await desktopBridge.computerSnapshot().catch((error: unknown) => error);
    expect(first).toBeInstanceOf(DesktopUnavailableError);
    expect((first as InstanceType<typeof DesktopUnavailableError>).code).toBe("not_available");
    await expect(desktopBridge.computerSnapshot()).rejects.toThrow("Electron desktop helper is unavailable: computerSnapshot");
    expect(calls).toHaveLength(1);
    // The helpers in desktop.ts go the same way.
    await expect(getDesktopHomeDir()).rejects.toThrow("__homeDir");
  });

  test("a server from before /desktop/command existed counts as not_available too", async () => {
    serve(() => Response.json({ code: "not_found", message: "Not found" }, { status: 404 }));
    await expect(desktopBridge.engineInfo()).rejects.toBeInstanceOf(DesktopUnavailableError);
  });

  test("other server errors keep their message", async () => {
    serve(() => Response.json({ code: "workspace_not_found", message: "This folder is not one of this server's workspaces." }, { status: 404 }));
    await expect(desktopBridge.listLocalSkills("D:\\elsewhere")).rejects.toThrow("not one of this server's workspaces");
  });

  test("paths are joined the way the server writes them, without asking it", async () => {
    const calls = serve(() => Response.json({}));
    expect(await joinDesktopPath("C:\\Clients\\Ambu", ".opencode", "skills")).toBe("C:\\Clients\\Ambu\\.opencode\\skills");
    expect(await joinDesktopPath("/srv/clients/", "ambu", "/skills/")).toBe("/srv/clients/ambu/skills");
    expect(joinServerPath(["/", "srv"])).toBe("/srv");
    expect(calls).toHaveLength(0);
  });

  test("show in folder downloads the file from the server", async () => {
    const calls = serve(() => new Response("account,amount\n", { headers: { "content-disposition": "attachment; filename=\"summary.csv\"" } }));
    const clicked: string[] = [];
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate = URL.createObjectURL;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) { clicked.push(this.download); };
    URL.createObjectURL = () => "blob:summary";
    try {
      await revealDesktopItemInDir("C:\\Clients\\Ambu\\Sep 2026\\summary.csv");
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
      URL.createObjectURL = originalCreate;
    }
    expect(calls[0]).toMatchObject({
      url: `http://yoraito.test:8787/desktop/file?path=${encodeURIComponent("C:\\Clients\\Ambu\\Sep 2026\\summary.csv")}`,
      method: "GET",
      auth: "Bearer client-token",
    });
    expect(clicked).toEqual(["summary.csv"]);
  });

  test("a refused download says why", async () => {
    serve(() => Response.json({ code: "path_outside_workspace", message: "Only files inside this server's workspaces can be downloaded." }, { status: 403 }));
    await expect(revealDesktopItemInDir("C:\\Windows\\win.ini")).rejects.toThrow("Only files inside this server's workspaces");
  });

  test("notifications use the browser's, and report a refusal instead of throwing", async () => {
    const calls = serve(() => Response.json({}));
    const original = (globalThis as { Notification?: unknown }).Notification;
    const shown: string[] = [];
    class FakeNotification {
      static permission: NotificationPermission = "granted";
      static requestPermission = async () => FakeNotification.permission;
      onclick: (() => void) | null = null;
      constructor(title: string) { shown.push(title); }
      close() {}
    }
    (window as unknown as { Notification: unknown }).Notification = FakeNotification;
    try {
      expect(await desktopBridge.desktopNotificationShow({ title: "Flow finished", body: "Bank rec is ready" })).toEqual({ ok: true });
      FakeNotification.permission = "denied";
      expect(await desktopBridge.desktopNotificationShow({ title: "Again" })).toEqual({ ok: false, reason: "permission-denied" });
    } finally {
      (window as unknown as { Notification: unknown }).Notification = original;
    }
    expect(shown).toEqual(["Flow finished"]);
    expect(calls).toHaveLength(0);
  });
});
