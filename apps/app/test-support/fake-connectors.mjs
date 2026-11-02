import { createServer } from "node:http";

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function startFakeConnectors({ port = 0 } = {}) {
  const state = { gustoTokenRequests: 0, gustoAuth: "", plaidBodies: [], avalaraBody: null, avalaraAuth: "" };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    let body = "";
    for await (const chunk of req) body += chunk;
    if (url.pathname === "/gusto/oauth/token") {
      state.gustoTokenRequests += 1;
      if (req.method !== "POST") return json(res, 405, { error: "method" });
      return json(res, 200, { access_token: "gusto-token", expires_in: 3600 });
    }
    if (url.pathname.startsWith("/gusto/v1/")) {
      state.gustoAuth = String(req.headers.authorization ?? "");
      if (url.pathname.endsWith("/employees")) return json(res, 200, [{ id: "e1", first_name: "Ada", last_name: "Lovelace" }]);
      if (url.pathname.endsWith("/payrolls")) return json(res, 200, [{ payroll_id: "p1", pay_period: { start_date: "2026-09-01", end_date: "2026-09-15" } }]);
      if (url.pathname.endsWith("/payrolls/p1")) return json(res, 200, { payroll_id: "p1", totals: { gross: 10000, net: 8000 } });
    }
    if (url.pathname === "/token") return json(res, 200, { access_token: "token", expires_in: 3600 });
    if (url.pathname.startsWith("/plaid/")) {
      const parsed = body ? JSON.parse(body) : {};
      state.plaidBodies.push({ path: url.pathname, body: parsed });
      if (url.pathname === "/plaid/accounts/get") return json(res, 200, { accounts: [{ account_id: "acc1", name: "Checking", balances: { current: 1000 } }] });
      if (url.pathname === "/plaid/transactions/get") return json(res, 200, { transactions: [{ transaction_id: "t1", amount: 12.5, date: "2026-09-30", name: "Vendor" }], total_transactions: 1 });
    }
    if (url.pathname === "/avalara/api/v2/utilities/ping") return json(res, 200, { version: "1.0", authenticated: true });
    if (url.pathname === "/avalara/api/v2/transactions/create") {
      state.avalaraAuth = String(req.headers.authorization ?? "");
      state.avalaraBody = JSON.parse(body || "{}");
      return json(res, 200, { code: "tx1", totalAmount: 100, totalTax: 8, lines: [{ lineNumber: "1", tax: 8 }] });
    }
    json(res, 404, { error: "not found" });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({ url: `http://127.0.0.1:${actualPort}`, state, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}
