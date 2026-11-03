import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserActionsTool, browserRunTool } from "../src/finance/operations/browser";
import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";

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

  test("downloads a file and ingests it into the data lake", async () => {
    const server = createServer((req, res) => {
      if (req.url === "/orders.csv") {
        res.writeHead(200, { "content-type": "text/csv", "content-disposition": "attachment; filename=orders.csv" });
        res.end("id,amount\n1,100\n2,200\n");
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><a href="/orders.csv" download>Download orders</a>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const dir = mkdtempSync(join(tmpdir(), "yoraito-browser-download-"));
    const saved = process.env.YORAITO_DATA_DIR;
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const downloaded = await browserActionsTool.run({
        startUrl: `http://127.0.0.1:${address.port}`,
        screenshotDir: join(dir, "shots"),
        actions: [{ kind: "click", target: { role: "link", name: "Download orders" } }],
      }) as { downloads: Array<{ path: string; filename: string }> };
      expect(downloaded.downloads).toHaveLength(1);
      expect(downloaded.downloads[0]?.filename).toBe("orders.csv");
      expect(readFileSync(downloaded.downloads[0]!.path, "utf8")).toContain("2,200");
      const ingest = await dataIngestTool.run({ snapshotId: "browser", sources: downloaded.downloads }) as { parquet: Array<{ table: string; rows: number }> };
      expect(ingest.parquet).toMatchObject([{ table: "orders", rows: 2 }]);
      const query = await queryDuckdbTool.run({ snapshotId: "browser", sql: "select sum(amount) as total from orders" }) as { rows: Array<{ total: number }> };
      expect(query.rows[0]?.total).toBe(300);
    } finally {
      if (saved === undefined) delete process.env.YORAITO_DATA_DIR; else process.env.YORAITO_DATA_DIR = saved;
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
