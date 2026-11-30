import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";

// React reads the DOM's event support when react-dom is first imported, so register the DOM first and import after.
let createRoot: typeof import("react-dom/client")["createRoot"];
let YoraitoWebSignIn: typeof import("../src/react-app/shell/yoraito-web-sign-in")["YoraitoWebSignIn"];
let yoraitoWebTokenAccepted: typeof import("../src/react-app/shell/yoraito-web-sign-in")["yoraitoWebTokenAccepted"];
let BootStateProvider: typeof import("../src/react-app/shell/boot-state")["BootStateProvider"];
let readOpenworkServerSettings: typeof import("../src/app/lib/openwork-server")["readOpenworkServerSettings"];
let writeOpenworkServerSettings: typeof import("../src/app/lib/openwork-server")["writeOpenworkServerSettings"];

const realFetch = globalThis.fetch;
let realAssign: typeof window.location.assign | undefined;
const GOOD = "good-token";

function serve(): string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    seen.push(`${String(input)} ${auth}`);
    if (auth === `Bearer ${GOOD}`) return Response.json({ items: [] });
    return Response.json({ code: "unauthorized" }, { status: 401 });
  }) as typeof fetch;
  return seen;
}

beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://yoraito.firm.example/welcome" });
  realAssign = window.location.assign;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createRoot = (await import("react-dom/client")).createRoot;
  ({ YoraitoWebSignIn, yoraitoWebTokenAccepted } = await import("../src/react-app/shell/yoraito-web-sign-in"));
  ({ BootStateProvider } = await import("../src/react-app/shell/boot-state"));
  ({ readOpenworkServerSettings, writeOpenworkServerSettings } = await import("../src/app/lib/openwork-server"));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  window.localStorage.clear();
});
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  GlobalRegistrator.unregister();
});

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<BootStateProvider><YoraitoWebSignIn /></BootStateProvider>); });
  const input = host.querySelector("input[type=password]") as HTMLInputElement;
  const submit = async (value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { (host.querySelector("form") as HTMLFormElement).requestSubmit(); });
    for (let index = 0; index < 5; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  };
  return { host, root, submit };
}

describe("web version: signing in to the server with its token", () => {
  test("a saved token is checked against the server", async () => {
    const seen = serve();
    expect(await yoraitoWebTokenAccepted()).toBe(false);
    expect(seen).toHaveLength(0);
    writeOpenworkServerSettings({ token: "stale" });
    expect(await yoraitoWebTokenAccepted()).toBe(false);
    writeOpenworkServerSettings({ token: GOOD });
    expect(await yoraitoWebTokenAccepted()).toBe(true);
    expect(seen.at(-1)).toBe(`https://yoraito.firm.example/workspaces Bearer ${GOOD}`);
  });

  test("a refused token says so and is not kept; an accepted one is kept and the app starts again", async () => {
    serve();
    const assigned: string[] = [];
    window.location.assign = ((url: string) => { assigned.push(url); }) as typeof window.location.assign;
    try {
      const { host, root, submit } = await render();
      expect(host.textContent).toContain("Sign in to this server");
      expect(host.textContent).not.toContain("OpenWork Cloud");
      await submit("wrong-token");
      expect(host.querySelector("[role=alert]")?.textContent).toContain("did not accept this token");
      expect(readOpenworkServerSettings().token).toBeUndefined();
      expect(assigned).toEqual([]);
      await submit(`  ${GOOD}  `);
      expect(readOpenworkServerSettings().token).toBe(GOOD);
      expect(assigned).toEqual(["/"]);
      await act(async () => { root.unmount(); });
      host.remove();
    } finally {
      if (realAssign) window.location.assign = realAssign;
    }
  });

  test("an unreachable server is reported as such", async () => {
    globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    const { host, root, submit } = await render();
    await submit(GOOD);
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Could not reach the server");
    expect(readOpenworkServerSettings().token).toBeUndefined();
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
