import { recordRotatedToken } from "../token-handoff";

export type QuickBooksConnection = {
  realmId: string;
  sandbox?: boolean;
  /** Test/self-host override; production uses Intuit. */
  apiBaseUrl?: string;
  oauthBaseUrl?: string;
  timeoutMs?: number;
  /** Environment prefix for credentials, e.g. YORAITO_QB. */
  envPrefix?: string;
};

export type QuickBooksConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  realmId: string;
  sandbox?: boolean;
  /** Test/self-host override; production uses Intuit. */
  apiBaseUrl?: string;
  oauthBaseUrl?: string;
  timeoutMs?: number;
};

export type QuickBooksFailure =
  | "auth"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "bad_response"
  | "unreachable"
  | "server_error";

export class QuickBooksError extends Error {
  readonly code: QuickBooksFailure;
  readonly status: number | null;

  constructor(code: QuickBooksFailure, message: string, status: number | null = null) {
    super(message);
    this.name = "QuickBooksError";
    this.code = code;
    this.status = status;
  }
}

type FetchLike = typeof fetch;

type Token = { accessToken: string; expiresAt: number };

/**
 * What one QuickBooks company's sign-in looks like right now. Shared by every client made in this process: each tool
 * call makes a new client, and a refresh token that was replaced during an earlier call must be the one used next.
 * It is started from the configured token, and started again if the configuration is given a different one.
 */
type Session = { seededWith: string; refreshToken: string; token: Token | null };
const sessions = new Map<string, Session>();

function sessionFor(config: QuickBooksConfig, apiBase: string): Session {
  const key = `${apiBase}|${config.realmId}|${config.clientId}`;
  const existing = sessions.get(key);
  if (existing && existing.seededWith === config.refreshToken) return existing;
  const fresh: Session = { seededWith: config.refreshToken, refreshToken: config.refreshToken, token: null };
  sessions.set(key, fresh);
  return fresh;
}

/** Forget every shared sign-in. For tests. */
export function resetQuickBooksSessions(): void {
  sessions.clear();
}

/** QuickBooks returns at most 1000 rows per query page. */
const QUERY_PAGE_SIZE = 1000;
/** A date-range search reads every page up to this many rows; past it the result says it was cut short. */
const SEARCH_ROW_CAP = 50_000;

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
}

function failureForStatus(status: number): QuickBooksFailure {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_response";
}

/**
 * Credentials stay in the environment (or a later OS keychain integration);
 * they never enter a model-visible tool argument.
 */
export function quickBooksConfigFromEnv(
  connection: QuickBooksConnection,
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): QuickBooksConfig {
  const prefix = connection.envPrefix ?? "YORAITO_QB";
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  const refreshToken = env[`${prefix}_REFRESH_TOKEN`];
  if (!clientId || !clientSecret || !refreshToken) {
    throw new QuickBooksError(
      "auth",
      `QuickBooks is not configured. Set ${prefix}_CLIENT_ID, ${prefix}_CLIENT_SECRET, and ${prefix}_REFRESH_TOKEN.`,
    );
  }
  return {
    clientId,
    clientSecret,
    refreshToken,
    realmId: connection.realmId,
    sandbox: connection.sandbox,
    apiBaseUrl: connection.apiBaseUrl,
    oauthBaseUrl: connection.oauthBaseUrl,
    timeoutMs: connection.timeoutMs,
  };
}

export function quickBooksConnectionFromEnv(environment: Record<string, string | undefined> = process.env): QuickBooksConnection {
  const realmId = environment.YORAITO_QB_REALM_ID?.trim();
  if (!realmId) throw new QuickBooksError("auth", "QuickBooks is not configured. Set the QuickBooks realm ID.");
  return {
    realmId,
    sandbox: environment.YORAITO_QB_SANDBOX === "true",
    apiBaseUrl: environment.YORAITO_QB_API_BASE_URL?.trim(),
    oauthBaseUrl: environment.YORAITO_QB_OAUTH_BASE_URL?.trim(),
  };
}

export type QuickBooksJournalLine = {
  accountId: string;
  amount: number;
  postingType: "Debit" | "Credit";
  description?: string;
};

export type QuickBooksJournalInput = {
  date: string;
  memo: string;
  docNumber?: string;
  currency?: string;
  lines: QuickBooksJournalLine[];
};

export type QuickBooksJournal = {
  id: string;
  syncToken: string;
  totalAmt: number;
  raw: unknown;
};

export type QuickBooksAccount = {
  id: string;
  name: string;
  fullyQualifiedName: string;
  accountType: string;
  accountSubType: string;
  classification: string;
  active: boolean;
};

/** Transactions whose lines carry an account that can be changed after the fact (bank-feed categorisation). */
export type QuickBooksRecategorizableEntity = "Purchase" | "Deposit";

export type QuickBooksTransactionRecord = {
  Id: string;
  SyncToken: string;
  TotalAmt?: number;
  TxnDate?: string;
  Line?: Array<Record<string, unknown> & { Id?: string; Amount?: number; Description?: string }>;
} & Record<string, unknown>;

/** Reports follow the company's default basis unless a close names one explicitly. */
export type QuickBooksAccountingMethod = "Accrual" | "Cash";

export type QuickBooksClient = {
  getCompany(): Promise<unknown>;
  listInvoices(input?: { since?: string; limit?: number }): Promise<unknown>;
  listExpenses(input?: { since?: string; limit?: number }): Promise<unknown>;
  searchTransactions(input: { entity: "Purchase" | "Deposit" | "JournalEntry" | "Transfer"; start: string; end: string; limit?: number }): Promise<unknown>;
  getBalanceSheet(input?: { asOf?: string; accountingMethod?: QuickBooksAccountingMethod }): Promise<unknown>;
  getProfitLoss(input: { start: string; end: string; accountingMethod?: QuickBooksAccountingMethod }): Promise<unknown>;
  getTrialBalance(input: { start: string; end: string; accountingMethod?: QuickBooksAccountingMethod }): Promise<unknown>;
  getCashFlow(input: { start: string; end: string }): Promise<unknown>;
  listAccounts(input?: { includeInactive?: boolean }): Promise<QuickBooksAccount[]>;
  getTransaction(input: { entity: QuickBooksRecategorizableEntity; id: string }): Promise<QuickBooksTransactionRecord>;
  /** Full update: `body` is the whole transaction as read (Id and SyncToken included), with the intended edits. */
  updateTransaction(input: { entity: QuickBooksRecategorizableEntity; body: QuickBooksTransactionRecord }): Promise<QuickBooksTransactionRecord>;
  createJournalEntry(input: QuickBooksJournalInput): Promise<QuickBooksJournal>;
  getJournalEntry(id: string): Promise<QuickBooksJournal>;
  voidJournalEntry(input: { id: string; syncToken: string }): Promise<QuickBooksJournal>;
};

export function createQuickBooksClient(
  config: QuickBooksConfig,
  fetchImpl: FetchLike = fetch,
): QuickBooksClient {
  const apiBase = config.apiBaseUrl ?? (config.sandbox
    ? "https://sandbox-quickbooks.api.intuit.com/v3"
    : "https://quickbooks.api.intuit.com/v3");
  const oauthBase = config.oauthBaseUrl ?? "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
  const timeoutMs = config.timeoutMs ?? 20_000;

  const withTimeout = async (input: string, init: RequestInit): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(input, { ...init, signal: controller.signal });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new QuickBooksError("unreachable", "QuickBooks did not respond before the timeout.");
      }
      throw new QuickBooksError("unreachable", "Could not reach QuickBooks.");
    } finally {
      clearTimeout(timer);
    }
  };

  const session = sessionFor(config, apiBase);

  const refresh = async (): Promise<string> => {
    if (session.token && session.token.expiresAt > Date.now() + 60_000) return session.token.accessToken;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: session.refreshToken,
    });
    const response = await withTimeout(oauthBase, {
      method: "POST",
      headers: {
        Authorization: basicAuth(config.clientId, config.clientSecret),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    });
    if (!response.ok) {
      // Intuit answers 400 invalid_grant when the refresh token is no longer the current one, and 401 when the app's keys are wrong.
      const reconnect = response.status === 400 || response.status === 401
        ? " QuickBooks no longer accepts the saved sign-in: it has expired or been replaced by a newer one. Reconnect QuickBooks in Settings."
        : "";
      throw new QuickBooksError(
        reconnect ? "auth" : failureForStatus(response.status),
        `QuickBooks token refresh failed with HTTP ${response.status}.${reconnect}`,
        response.status,
      );
    }
    const parsed = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!parsed.access_token) {
      throw new QuickBooksError("bad_response", "QuickBooks token response had no access token.");
    }
    session.token = {
      accessToken: parsed.access_token,
      expiresAt: Date.now() + (parsed.expires_in ?? 3600) * 1000,
    };
    // Intuit replaces the refresh token about every 24 hours and the old one stops working at once. Keep the new
    // one for every later call in this process, and hand it back to be saved, or the next start-up signs in with a dead one.
    if (parsed.refresh_token && parsed.refresh_token !== session.refreshToken) {
      session.refreshToken = parsed.refresh_token;
      await recordRotatedToken("quickbooks", { refreshToken: parsed.refresh_token });
    }
    return session.token.accessToken;
  };

  const request = async (path: string, query?: Record<string, string>): Promise<unknown> => {
    const accessToken = await refresh();
    const url = new URL(`${apiBase}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const response = await withTimeout(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Request-Id": crypto.randomUUID(),
      },
    });
    if (!response.ok) {
      throw new QuickBooksError(
        failureForStatus(response.status),
        `QuickBooks returned HTTP ${response.status}.`,
        response.status,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new QuickBooksError("bad_response", "QuickBooks returned malformed JSON.");
    }
  };

  /**
   * Run a query and follow QuickBooks' pages (STARTPOSITION/MAXRESULTS, at most 1000 per page) until `limit` rows are
   * collected or the data runs out. A single page used to be returned and the rest dropped without a word, so a busy
   * month silently lost transactions. When the limit stops the read while more may exist, `truncated` is true.
   */
  const query = async (sql: string, limit: number): Promise<unknown> => {
    const path = `/company/${config.realmId}/query`;
    let collected: unknown[] = [];
    let entity: string | null = null;
    let first: Record<string, unknown> = {};
    let truncated = false;
    for (let start = 1; collected.length < limit; start += QUERY_PAGE_SIZE) {
      const size = Math.min(QUERY_PAGE_SIZE, limit - collected.length);
      const page = await request(path, { query: `${sql} STARTPOSITION ${start} MAXRESULTS ${size}` }) as { QueryResponse?: Record<string, unknown> };
      const response = page.QueryResponse ?? {};
      if (entity === null) first = page as Record<string, unknown>;
      const found: string | undefined = Object.keys(response).find((name) => Array.isArray(response[name]));
      const key: string | null = entity ?? found ?? null;
      const rows = key && Array.isArray(response[key]) ? response[key] as unknown[] : [];
      if (entity === null) entity = key;
      collected = collected.concat(rows);
      if (rows.length < size) break;
      if (collected.length >= limit) truncated = true;
    }
    if (entity === null) return first;
    return { ...first, QueryResponse: { ...(first as { QueryResponse?: object }).QueryResponse, [entity]: collected, startPosition: 1, maxResults: collected.length }, ...(truncated ? { truncated: true } : {}) };
  };

  const writeJson = async (path: string, body: unknown): Promise<unknown> => {
    const accessToken = await refresh();
    const response = await withTimeout(`${apiBase}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Request-Id": crypto.randomUUID(),
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new QuickBooksError(
        failureForStatus(response.status),
        `QuickBooks returned HTTP ${response.status}.`,
        response.status,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new QuickBooksError("bad_response", "QuickBooks returned malformed JSON.");
    }
  };

  const journalFrom = (value: unknown): QuickBooksJournal => {
    const record = value as { JournalEntry?: { Id?: string; SyncToken?: string; TotalAmt?: number } };
    const entry = record.JournalEntry;
    if (!entry?.Id) throw new QuickBooksError("bad_response", "QuickBooks returned no journal entry id.");
    return {
      id: String(entry.Id),
      syncToken: String(entry.SyncToken ?? "0"),
      totalAmt: Number(entry.TotalAmt ?? 0),
      raw: value,
    };
  };

  return {
    getCompany: () => request(`/company/${config.realmId}/companyinfo/${config.realmId}`),
    listInvoices: (input = {}) =>
      query(
        `select * from Invoice${input.since ? ` where TxnDate >= '${input.since.replace(/'/g, "")}'` : ""}`,
        input.limit ?? 50,
      ),
    listExpenses: (input = {}) =>
      query(
        `select * from Purchase${input.since ? ` where TxnDate >= '${input.since.replace(/'/g, "")}'` : ""}`,
        input.limit ?? 50,
      ),
    searchTransactions: (input) => {
      const entity = ["Purchase", "Deposit", "JournalEntry", "Transfer"].includes(input.entity) ? input.entity : "Purchase";
      const start = input.start.replace(/'/g, "");
      const end = input.end.replace(/'/g, "");
      return query(`select * from ${entity} where TxnDate >= '${start}' and TxnDate <= '${end}'`, input.limit ?? SEARCH_ROW_CAP);
    },
    getBalanceSheet: (input = {}) =>
      request(`/company/${config.realmId}/reports/BalanceSheet`, {
        ...(input.asOf ? { date: input.asOf } : {}),
        ...(input.accountingMethod ? { accounting_method: input.accountingMethod } : {}),
      }),
    getProfitLoss: (input) =>
      request(`/company/${config.realmId}/reports/ProfitAndLoss`, {
        start_date: input.start,
        end_date: input.end,
        ...(input.accountingMethod ? { accounting_method: input.accountingMethod } : {}),
      }),
    getTrialBalance: (input) =>
      request(`/company/${config.realmId}/reports/TrialBalance`, {
        start_date: input.start,
        end_date: input.end,
        ...(input.accountingMethod ? { accounting_method: input.accountingMethod } : {}),
      }),
    getCashFlow: (input) =>
      request(`/company/${config.realmId}/reports/CashFlow`, {
        start_date: input.start,
        end_date: input.end,
      }),
    async listAccounts(input = {}) {
      const result = await query(`select * from Account${input.includeInactive ? "" : " where Active = true"}`, SEARCH_ROW_CAP) as {
        QueryResponse?: { Account?: Array<Record<string, unknown>> };
        truncated?: boolean;
      };
      if (result.truncated) throw new QuickBooksError("bad_response", "The chart of accounts is larger than this connector reads in one call.");
      return (result.QueryResponse?.Account ?? []).map((account) => ({
        id: String(account.Id),
        name: String(account.Name ?? ""),
        fullyQualifiedName: String(account.FullyQualifiedName ?? account.Name ?? ""),
        accountType: String(account.AccountType ?? ""),
        accountSubType: String(account.AccountSubType ?? ""),
        classification: String(account.Classification ?? ""),
        active: account.Active !== false,
      }));
    },
    async getTransaction(input) {
      const key = input.entity;
      const response = await request(`/company/${config.realmId}/${key.toLowerCase()}/${encodeURIComponent(input.id)}`) as Record<string, QuickBooksTransactionRecord | undefined>;
      const record = response[key];
      if (!record?.Id) throw new QuickBooksError("bad_response", `QuickBooks returned no ${key} for id ${input.id}.`);
      return record;
    },
    async updateTransaction(input) {
      const key = input.entity;
      const response = await writeJson(`/company/${config.realmId}/${key.toLowerCase()}`, input.body) as Record<string, QuickBooksTransactionRecord | undefined>;
      const record = response[key];
      if (!record?.Id) throw new QuickBooksError("bad_response", `QuickBooks returned no ${key} after the update.`);
      return record;
    },
    async createJournalEntry(input) {
      const body = {
        TxnDate: input.date,
        PrivateNote: input.memo,
        ...(input.docNumber ? { DocNumber: input.docNumber } : {}),
        ...(input.currency ? { CurrencyRef: { value: input.currency } } : {}),
        Line: input.lines.map((line) => ({
          DetailType: "JournalEntryLineDetail",
          Amount: line.amount,
          Description: line.description,
          JournalEntryLineDetail: {
            PostingType: line.postingType,
            AccountRef: { value: line.accountId },
          },
        })),
      };
      return journalFrom(await writeJson(`/company/${config.realmId}/journalentry`, body));
    },
    async getJournalEntry(id) {
      return journalFrom(await request(`/company/${config.realmId}/journalentry/${encodeURIComponent(id)}`));
    },
    async voidJournalEntry(input) {
      return journalFrom(await writeJson(`/company/${config.realmId}/journalentry?operation=void`, {
        Id: input.id,
        SyncToken: input.syncToken,
      }));
    },
  };
}
