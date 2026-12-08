import { isYoraitoDistribution } from "./distribution";

export const DEFAULT_POSTHOG_KEY = "phc_4YnPTlDVYPjgwKvLuNxhbHjV5kadgvd7XLzVHWnCXAI"; // gitleaks:allow -- public PostHog project key

/**
 * Resolve the PostHog project key. `raw` is VITE_OPENWORK_POSTHOG_KEY.
 * Unset uses the default key in prod builds and stays silent in dev builds.
 * Explicit strings are used after trim; an empty string disables analytics in any build.
 */
export function resolvePosthogKey(
  raw: unknown,
  isDev: boolean,
  yoraito: boolean = isYoraitoDistribution(),
): string {
  // YoraitoWork never sends product analytics, even if a key is compiled in.
  if (yoraito) return "";
  if (typeof raw === "string") return raw.trim(); // explicit value wins; "" disables
  return isDev ? "" : DEFAULT_POSTHOG_KEY;
}
