export type GustoFailure = "auth" | "forbidden" | "not_found" | "rate_limited" | "bad_response" | "unreachable" | "server_error";

export class GustoError extends Error {
  constructor(readonly code: GustoFailure, message: string, readonly status: number | null = null) {
    super(message);
    this.name = "GustoError";
  }
}

export type GustoConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  companyId: string;
  apiBaseUrl?: string;
  tokenUrl?: string;
  timeoutMs?: number;
};

function failureForStatus(status: number): GustoFailure {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_response";
}

export function gustoConfigFromEnv(environment: Record<string, string | undefined> = process.env): GustoConfig {
  const clientId = environment.YORAITO_GUSTO_CLIENT_ID?.trim();
  const clientSecret = environment.YORAITO_GUSTO_CLIENT_SECRET?.trim();
  const refreshToken = environment.YORAITO_GUSTO_REFRESH_TOKEN?.trim();
  const companyId = environment.YORAITO_GUSTO_COMPANY_ID?.trim();
  if (!clientId || !clientSecret || !refreshToken || !companyId) {
    throw new GustoError("auth", "Gusto is not configured. Set the Gusto client ID, client secret, refresh token, and company ID.");
  }
  return {
    clientId, clientSecret, refreshToken, companyId,
    apiBaseUrl: environment.YORAITO_GUSTO_API_BASE_URL?.trim(),
    tokenUrl: environment.YORAITO_GUSTO_TOKEN_URL?.trim(),
  };
}

type FetchLike = typeof fetch;
type Token = { accessToken: string; expiresAt: number };

export type GustoClient = {
  listEmployees(): Promise<unknown>;
  listPayrolls(input?: { start?: string; end?: string; limit?: number }): Promise<unknown>;
  getPayroll(id: string): Promise<unknown>;
};

export function createGustoClient(config: GustoConfig, fetchImpl: FetchLike = fetch): GustoClient {
  const base = (config.apiBaseUrl ?? "https://api.gusto.com").replace(/\/$/, "");
  const tokenUrl = config.tokenUrl ?? `${base}/oauth/token`;
  const timeoutMs = config.timeoutMs ?? 20_000;
  let token: Token | null = null;

  const request = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      if (!response.ok) throw new GustoError(failureForStatus(response.status), `Gusto returned HTTP ${response.status}.`, response.status);
      return response;
    } catch (error) {
      if (error instanceof GustoError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") throw new GustoError("unreachable", "Gusto did not respond before the timeout.");
      throw new GustoError("unreachable", "Could not reach Gusto.");
    } finally { clearTimeout(timer); }
  };

  const accessToken = async () => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.accessToken;
    const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: config.refreshToken, client_id: config.clientId, client_secret: config.clientSecret });
    const response = await request(tokenUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body });
    const parsed = await response.json().catch(() => null) as { access_token?: string; expires_in?: number } | null;
    if (!parsed?.access_token) throw new GustoError("bad_response", "Gusto token response had no access token.");
    token = { accessToken: parsed.access_token, expiresAt: Date.now() + (parsed.expires_in ?? 3600) * 1000 };
    return token.accessToken;
  };

  const get = async (path: string, query?: Record<string, string>): Promise<unknown> => {
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const response = await request(url.toString(), {
      headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json", "X-Gusto-API-Version": "2024-04-01" },
    });
    return response.json().catch(() => { throw new GustoError("bad_response", "Gusto returned malformed JSON."); });
  };

  return {
    listEmployees: () => get(`/v1/companies/${encodeURIComponent(config.companyId)}/employees`, { per: "100" }),
    listPayrolls: (input = {}) => get(`/v1/companies/${encodeURIComponent(config.companyId)}/payrolls`, {
      ...(input.start ? { start_date: input.start } : {}),
      ...(input.end ? { end_date: input.end } : {}),
      per: String(input.limit ?? 100),
    }),
    getPayroll: (id) => get(`/v1/companies/${encodeURIComponent(config.companyId)}/payrolls/${encodeURIComponent(id)}`),
  };
}
