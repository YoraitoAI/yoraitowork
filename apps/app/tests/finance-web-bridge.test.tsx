import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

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

const { desktopBridge } = await import("../src/app/lib/desktop");
const { financeArtifactTarget } = await import("../src/react-app/domains/finance-flows/artifact-handoff");
const { FinanceFlowsPage } = await import("../src/react-app/domains/finance-flows/finance-flows-page");
const { forgetFinanceWebStatus } = await import("../src/app/lib/finance-web-bridge");
const { FolderPickerDialog } = await import("../src/react-app/domains/finance-flows/folder-picker-dialog");

type Call = { url: string; method: string; auth: string | null; body: unknown };
const realFetch = globalThis.fetch;

function serve(answer: (command: string, args: unknown[]) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body ?? null;
    calls.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), body });
    const command = url.match(/\/finance\/command\/([^/?]+)/)?.[1] ?? url.replace("http://yoraito.test:8787", "");
    const reply = answer(command, (body as { args?: unknown[] } | null)?.args ?? []);
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://yoraito.test:8787/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetFinanceWebStatus();
  delete (window as unknown as { __OPENWORK_ELECTRON__?: unknown }).__OPENWORK_ELECTRON__;
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

describe("web version: finance calls go to the server", () => {
  test("without Electron, a finance call is a POST with the client token and its arguments", async () => {
    const calls = serve(() => ({ body: { result: [{ runId: "r1", status: "ok" }] } }));
    const runs = await desktopBridge.financeFlowRuns("month-end");
    expect(runs).toEqual([{ runId: "r1", status: "ok" }]);
    expect(calls).toEqual([{ url: "http://yoraito.test:8787/finance/command/financeFlowRuns", method: "POST", auth: "Bearer client-token", body: { args: ["month-end"] } }]);
  });

  test("a binary run output comes back as bytes, as the desktop returns it", async () => {
    serve(() => ({ body: { result: { kind: "binary", data: btoa(String.fromCharCode(80, 75, 3, 4)), encoding: "base64", contentType: "application/zip", updatedAt: 1 } } }));
    const artifact = await desktopBridge.financeArtifactRead("/data/out.xlsx") as { kind: string; data: Uint8Array };
    expect(artifact.kind).toBe("binary");
    expect([...artifact.data]).toEqual([80, 75, 3, 4]);
    expect("encoding" in artifact).toBe(false);
  });

  test("the server's reason for refusing reaches the page", async () => {
    serve(() => ({ status: 400, body: { code: "finance_command_failed", message: "The proposer cannot approve their own action." } }));
    await expect(desktopBridge.financeFlowApprove("a1")).rejects.toThrow("The proposer cannot approve their own action.");
  });

  test("Show in folder downloads the file instead", async () => {
    serve(() => ({ body: { result: { kind: "text", data: "a,b\n1,2\n", contentType: "text/csv; charset=utf-8", updatedAt: 1 } } }));
    const created: string[] = [];
    const clicked: string[] = [];
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = (() => { created.push("blob"); return "blob:yoraito/1"; }) as typeof URL.createObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) { clicked.push(this.download); };
    try {
      const result = await desktopBridge.financeFlowRevealArtifact("C:\\Clients\\Demo\\out.csv");
      expect(result).toMatchObject({ ok: true, downloaded: true });
      expect(created).toEqual(["blob"]);
      expect(clicked).toEqual(["out.csv"]);
    } finally {
      URL.createObjectURL = originalCreate;
      HTMLAnchorElement.prototype.click = originalClick;
    }
  });

  test("a desktop call the server does not offer still says the desktop helper is missing", async () => {
    const calls = serve(() => ({ status: 501, body: { code: "not_available", command: "getOpenworkUiMcpCommand" } }));
    await expect(desktopBridge.getOpenworkUiMcpCommand()).rejects.toThrow("Electron desktop helper is unavailable");
    expect(calls.map((call) => call.url)).toEqual(["http://yoraito.test:8787/desktop/command/getOpenworkUiMcpCommand"]);
  });
});

describe("run output paths", () => {
  test("a Windows path written with backslashes is absolute and keeps its folder", () => {
    const target = financeArtifactTarget("C:\\Clients\\Demo\\summary.xlsx", "C:\\Clients\\Demo\\workspace");
    expect(target?.kind).toBe("file");
    expect((target as { value: string }).value).toBe("C:/Clients/Demo/summary.xlsx");
  });

  test("a relative path is taken from the workspace", () => {
    const target = financeArtifactTarget("out/summary.xlsx", "C:\\Clients\\Demo\\workspace");
    expect((target as { value: string }).value).toBe("C:/Clients/Demo/workspace/out/summary.xlsx");
  });
});

describe("the Flows page in a browser", () => {
  async function render() {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => { root.render(<FinanceFlowsPage />); });
    for (let index = 0; index < 20; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    return { host, root };
  }

  test("loads from the server when it offers the workbench", async () => {
    const calls = serve((command) => {
      if (command === "/finance/status") return { body: { enabled: true } };
      if (command === "financeClientList") return { body: { result: { activeId: "demo", clients: [{ id: "demo", name: "Demo Co", baseCurrency: "INR", active: true }] } } };
      if (command === "financeLocalActor") return { body: { result: { username: "alex", id: "alex", roles: ["admin"] } } };
      if (command === "financeDataSnapshotList") return { body: { result: { snapshots: [] } } };
      if (command === "financeConnectorList") return { body: { result: [] } };
      return { body: { result: [] } };
    });
    const { host, root } = await render();
    expect(host.textContent).toContain("Demo Co");
    expect(host.textContent).not.toContain("need the YoraitoWork desktop app");
    expect(calls.some((call) => call.url.endsWith("/finance/command/financeFlowList"))).toBe(true);
    await act(async () => { root.unmount(); });
    host.remove();
  });

  test("says what is needed when the server does not offer it", async () => {
    serve((command) => (command === "/finance/status" ? { body: { enabled: false } } : { status: 404, body: { message: "not here" } }));
    const { host, root } = await render();
    expect(host.textContent).toContain("Flow authoring and approvals need the YoraitoWork desktop app, or the web version started with pnpm yoraito:web.");
    await act(async () => { root.unmount(); });
    host.remove();
  });
});

describe("picking a folder on the server", () => {
  test("starts from the allowed folders, goes down and up, and returns the chosen folder", async () => {
    const listings: Record<string, unknown> = {
      "/finance/folders": { path: null, parent: null, folders: [{ name: "C:/firm/workspace", path: "C:/firm/workspace" }] },
      "/finance/folders?path=C%3A%2Ffirm%2Fworkspace": { path: "C:/firm/workspace", parent: null, folders: [{ name: "Clients", path: "C:/firm/workspace/Clients" }] },
      "/finance/folders?path=C%3A%2Ffirm%2Fworkspace%2FClients": { path: "C:/firm/workspace/Clients", parent: "C:/firm/workspace", folders: [{ name: "Ambu", path: "C:/firm/workspace/Clients/Ambu" }] },
    };
    const calls = serve((command) => (command in listings ? { body: listings[command] } : { status: 400, body: { message: "That folder is outside the folders the web version may use." } }));
    const chosen: string[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const settle = async () => { for (let index = 0; index < 10; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
    await act(async () => { root.render(<FolderPickerDialog open title="Choose a folder to watch" onChoose={(path) => chosen.push(path)} onCancel={() => undefined} />); });
    await settle();
    const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent?.includes(label)) as HTMLButtonElement;
    expect(button("Use this folder").disabled).toBe(true);
    await act(async () => { button("C:/firm/workspace").click(); });
    await settle();
    await act(async () => { button("Clients").click(); });
    await settle();
    expect(host.querySelector("[data-folder-current]")?.textContent).toBe("C:/firm/workspace/Clients");
    expect(host.querySelector("[data-folder-entry='Ambu']")).not.toBeNull();
    await act(async () => { button("Up one folder").click(); });
    await settle();
    expect(host.querySelector("[data-folder-current]")?.textContent).toBe("C:/firm/workspace");
    await act(async () => { button("Clients").click(); });
    await settle();
    await act(async () => { button("Use this folder").click(); });
    expect(chosen).toEqual(["C:/firm/workspace/Clients"]);
    expect(calls.every((call) => call.auth === "Bearer client-token")).toBe(true);
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
