import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createQuickBooksClient, resetQuickBooksSessions } from "../src/finance/connectors/quickbooks/client";

beforeEach(() => resetQuickBooksSessions());

// A local fake QuickBooks that behaves like the real query API: it honours MAXRESULTS and STARTPOSITION and never
// returns more than 1000 rows in a page. `total` is changed per test.
let total = 2500;
let server: ReturnType<typeof Bun.serve>;
let queries: string[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/token") return Response.json({ access_token: "tok", expires_in: 3600 });
      if (url.pathname.endsWith("/query")) {
        const sql = url.searchParams.get("query") ?? "";
        queries.push(sql);
        const max = Math.min(1000, Number(/MAXRESULTS (\d+)/.exec(sql)?.[1] ?? 100));
        const start = Number(/STARTPOSITION (\d+)/.exec(sql)?.[1] ?? 1);
        const page = Array.from({ length: Math.max(0, Math.min(max, total - (start - 1))) }, (_, i) => ({ Id: String(start + i), TxnDate: "2026-10-15" }));
        // Like QuickBooks, an empty result has no entity array at all.
        return Response.json({ QueryResponse: page.length ? { Purchase: page, startPosition: start, maxResults: page.length } : {} });
      }
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => server.stop(true));

const client = () => createQuickBooksClient({
  clientId: "id", clientSecret: "secret", refreshToken: "refresh", realmId: "123",
  apiBaseUrl: `http://127.0.0.1:${server.port}/v3`, oauthBaseUrl: `http://127.0.0.1:${server.port}/token`,
});
type Result = { QueryResponse: { Purchase?: Array<{ Id: string }>; maxResults?: number }; truncated?: boolean };
const search = async () => await client().searchTransactions({ entity: "Purchase", start: "2026-10-01", end: "2026-10-31" }) as Result;

describe("QuickBooks queries follow every page", () => {
  test("a date-range search returns all 2,500 transactions, in order, with no duplicates", async () => {
    total = 2500; queries = [];
    const result = await search();
    const ids = result.QueryResponse.Purchase!.map((row) => row.Id);
    expect(ids.length).toBe(2500);
    expect(new Set(ids).size).toBe(2500);
    expect(ids[0]).toBe("1");
    expect(ids[2499]).toBe("2500");
    expect(result.QueryResponse.maxResults).toBe(2500);
    expect(result.truncated).toBeUndefined();
    expect(queries.length).toBe(3);
  });

  test("a result that is an exact multiple of the page size is complete and not marked cut short", async () => {
    total = 2000; queries = [];
    const result = await search();
    expect(result.QueryResponse.Purchase!.length).toBe(2000);
    expect(result.truncated).toBeUndefined();
  });

  test("a result smaller than a page needs one request", async () => {
    total = 40; queries = [];
    expect((await search()).QueryResponse.Purchase!.length).toBe(40);
    expect(queries.length).toBe(1);
  });

  test("no matching transactions gives an empty result, not an error", async () => {
    total = 0;
    const result = await search();
    expect(result.QueryResponse.Purchase).toBeUndefined();
  });

  test("a requested limit stops early and says there may be more", async () => {
    total = 2500; queries = [];
    const result = await client().listExpenses({ limit: 50 }) as Result;
    expect(result.QueryResponse.Purchase!.length).toBe(50);
    expect(result.truncated).toBe(true);
    expect(queries.length).toBe(1);
  });

  test("a limit larger than the data returns everything and is not marked cut short", async () => {
    total = 120;
    const result = await client().listExpenses({ limit: 500 }) as Result;
    expect(result.QueryResponse.Purchase!.length).toBe(120);
    expect(result.truncated).toBeUndefined();
  });
});
