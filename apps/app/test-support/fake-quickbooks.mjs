import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function startFakeQuickBooks({ port = 0 } = {}) {
  const state = {
    tokenRequests: 0,
    apiRequests: 0,
    lastAuthorization: "",
    lastRequestId: "",
    lastQuery: "",
    journalRequests: 0,
    lastJournalBody: null,
    lastVoidBody: null,
    failToken: false,
    failApi: 0,
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/oauth2/v1/tokens/bearer") {
      state.tokenRequests += 1;
      if (state.failToken) return send(res, 401, { error: "invalid_grant" });
      return send(res, 200, { access_token: "fake-access-token", expires_in: 3600, token_type: "bearer" });
    }
    state.apiRequests += 1;
    state.lastAuthorization = String(req.headers.authorization ?? "");
    state.lastRequestId = String(req.headers["request-id"] ?? "");
    if (state.failApi) return send(res, state.failApi, { Fault: { Error: [{ message: "fake failure" }] } });

    if (url.pathname.endsWith("/companyinfo/realm-1")) {
      return send(res, 200, { CompanyInfo: { CompanyName: "Acme Demo", Country: "IN" } });
    }
    if (url.pathname.endsWith("/journalentry") && req.method === "POST" && !url.searchParams.has("operation")) {
      let body = "";
      for await (const chunk of req) body += chunk;
      state.journalRequests += 1;
      state.lastJournalBody = JSON.parse(body || "{}");
      const total = (state.lastJournalBody.Line ?? []).reduce((sum, line) => sum + Number(line.Amount ?? 0), 0) / 2;
      return send(res, 200, { JournalEntry: { Id: "je-1", SyncToken: "0", TotalAmt: total, ...state.lastJournalBody } });
    }
    if (url.pathname.endsWith("/journalentry/je-1")) {
      return send(res, 200, { JournalEntry: { Id: "je-1", SyncToken: "0", TotalAmt: 25000 } });
    }
    if (url.pathname.endsWith("/journalentry") && url.searchParams.get("operation") === "void") {
      let body = "";
      for await (const chunk of req) body += chunk;
      state.lastVoidBody = JSON.parse(body || "{}");
      return send(res, 200, { JournalEntry: { Id: "je-1", SyncToken: "1", status: "Voided" } });
    }
    if (url.pathname.endsWith("/query")) {
      state.lastQuery = String(url.searchParams.get("query") ?? "");
      if (state.lastQuery.includes("Invoice")) {
        return send(res, 200, { QueryResponse: { Invoice: [{ Id: "1", TotalAmt: 125000 }] } });
      }
      return send(res, 200, { QueryResponse: { Purchase: [{ Id: "2", TotalAmt: 45000 }] } });
    }
    if (url.pathname.endsWith("/reports/BalanceSheet")) {
      return send(res, 200, { Header: { ReportName: "BalanceSheet" }, Rows: { Row: [] } });
    }
    if (url.pathname.endsWith("/reports/ProfitAndLoss")) {
      return send(res, 200, { Header: { ReportName: "ProfitAndLoss" }, Rows: { Row: [] } });
    }
    send(res, 404, { error: "not found" });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fake = await startFakeQuickBooks({ port: Number(process.env.FAKE_QB_PORT ?? 5304) });
  console.log(`fake QuickBooks on ${fake.url}`);
}
