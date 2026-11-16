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
    /** Lifetime of each access token. Under a minute, every call refreshes (the client refreshes within 60 s of expiry). */
    accessTokenSeconds: 3600,
    rotateRefreshTokens: false,
    trialBalanceOutBy: 0,
    currentRefreshToken: "refresh",
    rotations: 0,
    lastRefreshToken: "",
    accounts: [
      { Id: "60", Name: "Uncategorized Expense", FullyQualifiedName: "Uncategorized Expense", AccountType: "Expense", AccountSubType: "OtherMiscellaneousServiceCost", Classification: "Expense", Active: true },
      { Id: "61", Name: "Software", FullyQualifiedName: "Operating:Software", AccountType: "Expense", AccountSubType: "OfficeGeneralAdministrativeExpenses", Classification: "Expense", Active: true },
      { Id: "62", Name: "Travel", FullyQualifiedName: "Operating:Travel", AccountType: "Expense", AccountSubType: "TravelMeals", Classification: "Expense", Active: true },
    ],
    purchaseUpdates: 0,
    lastPurchaseBody: null,
    ignoreUpdate: false,
    purchase: {
      Id: "p-1",
      SyncToken: "3",
      TxnDate: "2026-02-10",
      TotalAmt: 150,
      Line: [
        { Id: "1", Amount: 100, Description: "Figma", DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: "60", name: "Uncategorized Expense" } } },
        { Id: "2", Amount: 50, Description: "Stationery", DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: "60", name: "Uncategorized Expense" } } },
      ],
    },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/oauth2/v1/tokens/bearer") {
      state.tokenRequests += 1;
      if (state.failToken) return send(res, 401, { error: "invalid_grant" });
      let form = "";
      for await (const chunk of req) form += chunk;
      state.lastRefreshToken = new URLSearchParams(form).get("refresh_token") ?? "";
      const issued = { access_token: "fake-access-token", expires_in: state.accessTokenSeconds, token_type: "bearer" };
      if (!state.rotateRefreshTokens) return send(res, 200, issued);
      // Like Intuit: only the newest refresh token works, and every refresh replaces it.
      if (state.lastRefreshToken !== state.currentRefreshToken) return send(res, 400, { error: "invalid_grant" });
      state.rotations += 1;
      state.currentRefreshToken = `refresh-${state.rotations}`;
      return send(res, 200, { ...issued, refresh_token: state.currentRefreshToken });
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
      if (state.lastQuery.includes("from Account")) {
        return send(res, 200, { QueryResponse: { Account: state.accounts } });
      }
      if (state.lastQuery.includes("Invoice")) {
        return send(res, 200, { QueryResponse: { Invoice: [{ Id: "1", TotalAmt: 125000 }] } });
      }
      return send(res, 200, { QueryResponse: { Purchase: [{ Id: "2", TotalAmt: 45000 }] } });
    }
    if (url.pathname.endsWith("/reports/BalanceSheet")) {
      return send(res, 200, { Header: { ReportName: "BalanceSheet" }, Rows: { Row: [] } });
    }
    if (url.pathname.endsWith("/reports/ProfitAndLoss")) {
      const start = url.searchParams.get("start_date") ?? "";
      const end = url.searchParams.get("end_date") ?? "";
      const row = (name, value) => ({ type: "Data", ColData: [{ value: name }, { value }] });
      return send(res, 200, {
        Header: { ReportName: "ProfitAndLoss", StartPeriod: start, EndPeriod: end, ReportBasis: "Accrual", Currency: "USD" },
        Columns: { Column: [{ ColTitle: "", ColType: "Account" }, { ColTitle: "Total", ColType: "Money" }] },
        Rows: { Row: [
          { type: "Section", group: "Income", Header: { ColData: [{ value: "Income" }, { value: "" }] }, Rows: { Row: [row("Quantum", "5,800.00")] }, Summary: { ColData: [{ value: "Total Income" }, { value: "5,800.00" }] } },
          { type: "Section", group: "Expenses", Header: { ColData: [{ value: "Expenses" }, { value: "" }] }, Rows: { Row: [row("Rent", "800.00")] }, Summary: { ColData: [{ value: "Total Expenses" }, { value: "800.00" }] } },
          { type: "Section", group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "5,000.00" }] } },
        ] },
      });
    }
    if (url.pathname.endsWith("/purchase/p-1") && req.method === "GET") {
      return send(res, 200, { Purchase: state.purchase });
    }
    if (url.pathname.endsWith("/purchase") && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      state.lastPurchaseBody = JSON.parse(body || "{}");
      state.purchaseUpdates += 1;
      // `ignoreUpdate` simulates QuickBooks accepting a write but not applying it, to test the read-back.
      if (!state.ignoreUpdate) state.purchase = { ...state.lastPurchaseBody, SyncToken: String(Number(state.purchase.SyncToken) + 1) };
      return send(res, 200, { Purchase: state.purchase });
    }
    if (url.pathname.endsWith("/reports/TrialBalance")) {
      state.lastReportQuery = url.search;
      const line = (name, debit, credit) => ({ type: "Data", ColData: [{ value: name }, { value: debit }, { value: credit }] });
      // `trialBalanceOutBy` makes the credits short by that much, to test the gate that stops an unbalanced ledger.
      const credit = (5800 - state.trialBalanceOutBy).toFixed(2);
      return send(res, 200, {
        Header: { ReportName: "TrialBalance", StartPeriod: url.searchParams.get("start_date") ?? "", EndPeriod: url.searchParams.get("end_date") ?? "", ReportBasis: "Accrual", Currency: "USD" },
        Columns: { Column: [{ ColTitle: "", ColType: "Account" }, { ColTitle: "Debit", ColType: "Money" }, { ColTitle: "Credit", ColType: "Money" }] },
        Rows: { Row: [
          line("Cash at bank", "5,000.00", ""), line("Rent", "800.00", ""), line("Revenue", "", credit),
          { type: "Section", group: "GrandTotal", Summary: { ColData: [{ value: "TOTAL" }, { value: "5,800.00" }, { value: credit }] } },
        ] },
      });
    }
    if (url.pathname.endsWith("/reports/CashFlow")) {
      state.lastReportQuery = url.search;
      return send(res, 200, { Header: { ReportName: "CashFlow" }, Rows: { Row: [] } });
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
