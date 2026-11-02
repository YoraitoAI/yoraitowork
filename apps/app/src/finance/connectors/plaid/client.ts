export type PlaidFailure = "auth" | "forbidden" | "not_found" | "rate_limited" | "bad_response" | "unreachable" | "server_error";

export class PlaidError extends Error {
  constructor(readonly code: PlaidFailure, message: string, readonly status: number | null = null) {
    super(message);
    this.name = "PlaidError";
  }
}

export type PlaidConfig = { clientId: string; secret: string; accessToken: string; environment?: "sandbox" | "production"; apiBaseUrl?: string; timeoutMs?: number };

function failureForStatus(status: number): PlaidFailure {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_response";
}

export function plaidConfigFromEnv(environment: Record<string, string | undefined> = process.env): PlaidConfig {
  const clientId = environment.YORAITO_PLAID_CLIENT_ID?.trim();
  const secret = environment.YORAITO_PLAID_SECRET?.trim();
  const accessToken = environment.YORAITO_PLAID_ACCESS_TOKEN?.trim();
  const mode = environment.YORAITO_PLAID_ENVIRONMENT?.trim() === "production" ? "production" : "sandbox";
  if (!clientId || !secret || !accessToken) throw new PlaidError("auth", "The bank feed is not configured. Set the Plaid client ID, secret, and access token.");
  return { clientId, secret, accessToken, environment: mode, apiBaseUrl: environment.YORAITO_PLAID_API_BASE_URL?.trim() };
}

type FetchLike = typeof fetch;
export type PlaidClient = {
  accounts(): Promise<unknown>;
  transactions(input: { start: string; end: string; limit?: number }): Promise<unknown>;
};

export function createPlaidClient(config: PlaidConfig, fetchImpl: FetchLike = fetch): PlaidClient {
  const base = (config.apiBaseUrl ?? (config.environment === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com")).replace(/\/$/, "");
  const timeoutMs = config.timeoutMs ?? 20_000;
  const post = async (path: string, extra: Record<string, unknown> = {}): Promise<unknown> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ client_id: config.clientId, secret: config.secret, access_token: config.accessToken, ...extra }),
      });
      if (!response.ok) throw new PlaidError(failureForStatus(response.status), `Bank feed returned HTTP ${response.status}.`, response.status);
      return await response.json();
    } catch (error) {
      if (error instanceof PlaidError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") throw new PlaidError("unreachable", "The bank feed did not respond before the timeout.");
      throw new PlaidError("unreachable", "Could not reach the bank feed.");
    } finally { clearTimeout(timer); }
  };
  return {
    accounts: () => post("/accounts/get"),
    transactions: (input) => post("/transactions/get", { start_date: input.start, end_date: input.end, options: { count: Math.min(Math.max(input.limit ?? 500, 1), 500) } }),
  };
}
