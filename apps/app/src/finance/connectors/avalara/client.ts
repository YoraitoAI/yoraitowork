export type AvalaraFailure = "auth" | "forbidden" | "not_found" | "rate_limited" | "bad_response" | "unreachable" | "server_error";

export class AvalaraError extends Error {
  constructor(readonly code: AvalaraFailure, message: string, readonly status: number | null = null) {
    super(message);
    this.name = "AvalaraError";
  }
}

export type AvalaraConfig = { accountId: string; licenseKey: string; companyCode: string; environment?: "sandbox" | "production"; apiBaseUrl?: string; timeoutMs?: number };

export type AvalaraLine = { number?: string; amount: number; quantity?: number; description?: string; taxCode?: string };
export type AvalaraAddress = { line1?: string; city?: string; region?: string; postalCode?: string; country?: string };

export type AvalaraInvoice = {
  date: string;
  customerCode: string;
  address: AvalaraAddress;
  lines: AvalaraLine[];
  description?: string;
};

function failureForStatus(status: number): AvalaraFailure {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_response";
}

export function avalaraConfigFromEnv(environment: Record<string, string | undefined> = process.env): AvalaraConfig {
  const accountId = environment.YORAITO_AVALARA_ACCOUNT_ID?.trim();
  const licenseKey = environment.YORAITO_AVALARA_LICENSE_KEY?.trim();
  const companyCode = environment.YORAITO_AVALARA_COMPANY_CODE?.trim();
  if (!accountId || !licenseKey || !companyCode) throw new AvalaraError("auth", "Avalara is not configured. Set the account ID, license key, and company code.");
  return { accountId, licenseKey, companyCode, environment: environment.YORAITO_AVALARA_ENVIRONMENT?.trim() === "production" ? "production" : "sandbox", apiBaseUrl: environment.YORAITO_AVALARA_API_BASE_URL?.trim() };
}

type FetchLike = typeof fetch;
export type AvalaraClient = { calculateTax(invoice: AvalaraInvoice): Promise<unknown>; ping(): Promise<unknown> };

export function createAvalaraClient(config: AvalaraConfig, fetchImpl: FetchLike = fetch): AvalaraClient {
  const base = (config.apiBaseUrl ?? (config.environment === "production" ? "https://rest.avatax.com" : "https://sandbox-rest.avatax.com")).replace(/\/$/, "");
  const timeoutMs = config.timeoutMs ?? 20_000;
  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${path}`, {
        ...init, signal: controller.signal,
        headers: { Authorization: `Basic ${btoa(`${config.accountId}:${config.licenseKey}`)}`, Accept: "application/json", ...(init.headers ?? {}) },
      });
      if (!response.ok) throw new AvalaraError(failureForStatus(response.status), `Avalara returned HTTP ${response.status}.`, response.status);
      return response;
    } catch (error) {
      if (error instanceof AvalaraError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") throw new AvalaraError("unreachable", "Avalara did not respond before the timeout.");
      throw new AvalaraError("unreachable", "Could not reach Avalara.");
    } finally { clearTimeout(timer); }
  };

  return {
    async ping() { return (await request("/api/v2/utilities/ping")).json(); },
    async calculateTax(invoice) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${base}/api/v2/transactions/create`, {
          method: "POST", signal: controller.signal,
          headers: {
            Authorization: `Basic ${btoa(`${config.accountId}:${config.licenseKey}`)}`,
            "Content-Type": "application/json", Accept: "application/json",
          },
          body: JSON.stringify({
            type: "SalesInvoice", companyCode: config.companyCode,
            date: invoice.date, customerCode: invoice.customerCode,
            description: invoice.description,
            addresses: { singleLocation: invoice.address },
            lines: invoice.lines.map((line) => ({
              number: line.number, amount: line.amount, quantity: line.quantity ?? 1,
              description: line.description, taxCode: line.taxCode,
            })),
            commit: false,
          }),
        });
        if (!response.ok) throw new AvalaraError(failureForStatus(response.status), `Avalara returned HTTP ${response.status}.`, response.status);
        return await response.json();
      } catch (error) {
        if (error instanceof AvalaraError) throw error;
        if (error instanceof DOMException && error.name === "AbortError") throw new AvalaraError("unreachable", "Avalara did not respond before the timeout.");
        throw new AvalaraError("unreachable", "Could not reach Avalara.");
      } finally { clearTimeout(timer); }
    },
  };
}
