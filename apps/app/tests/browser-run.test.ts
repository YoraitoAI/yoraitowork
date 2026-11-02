import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserActionsTool, browserRunTool } from "../src/finance/operations/browser";

describe("browser demonstration replay", () => {
  test("navigates, fills, clicks, extracts, and writes screenshots", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><label>Name<input aria-label="Name"></label><button onclick="document.querySelector('h1').textContent='Hello '+document.querySelector('input').value">Greet</button><h1>Waiting</h1>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const dir = mkdtempSync(join(tmpdir(), "yoraito-browser-"));
    try {
      const result = await browserRunTool.run({
        startUrl: `http://127.0.0.1:${address.port}`,
        inputs: { name: "Ada" },
        screenshotDir: dir,
        steps: [
          { id: 1, kind: "navigate" },
          { id: 2, kind: "fill", target: { role: "textbox", name: "Name" }, parameter: "name" },
          { id: 3, kind: "click", target: { role: "button", name: "Greet" } },
          { id: 4, kind: "extract", target: { role: "heading", name: "Hello Ada" }, field: "greeting" },
        ],
      }) as { fields: Record<string, string>; screenshots: string[]; steps: number };
      expect(result.fields.greeting).toBe("Hello Ada");
      expect(result.steps).toBe(4);
      expect(result.screenshots).toHaveLength(4);
      expect(statSync(result.screenshots[0]!).size).toBeGreaterThan(0);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("replays captured browser actions with accessible targets", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><label>Name<input aria-label="Name"></label><button onclick="document.querySelector('h1').textContent='Hello '+document.querySelector('input').value">Greet</button><h1>Waiting</h1>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const dir = mkdtempSync(join(tmpdir(), "yoraito-browser-actions-"));
    try {
      const result = await browserActionsTool.run({
        startUrl: `http://127.0.0.1:${address.port}`,
        screenshotDir: dir,
        actions: [
          { kind: "fill", target: { role: "textbox", name: "Name" }, value: "Ada" },
          { kind: "click", target: { role: "button", name: "Greet" } },
        ],
      }) as { screenshots: string[]; steps: number };
      expect(result.steps).toBe(2);
      expect(result.screenshots).toHaveLength(2);
      expect(statSync(result.screenshots[1]!).size).toBeGreaterThan(0);
    } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});

import { browserDemoToFlow } from "../src/finance/flows/browser";
import { validateFlowDefinition } from "../src/finance/flows/runner";
import { createFinanceToolRegistry } from "../src/finance/tools";

test("converts a finished browser demonstration into a valid flow", () => {
  const demo = { id: "11111111-1111-4111-8111-111111111111", phase: "draft", tabId: "tab", steps: [{ id: 1, kind: "navigate" as const }, { id: 2, kind: "click" as const, target: { role: "button", name: "Greet" } }] };
  const flow = browserDemoToFlow({ demo, id: "browser-demo", name: "Browser demo" });
  expect(flow.inputSlots.map((slot) => slot.name)).toEqual(["startUrl", "parameters"]);
  expect(validateFlowDefinition(flow, createFinanceToolRegistry())).toEqual([]);
});
