import { readDesktopDistributionInfo } from "./desktop";

/** The packaged YoraitoWork app must not surface OpenWork Cloud sign-in. */
export function isYoraitoDistribution(): boolean {
  return readDesktopDistributionInfo().flavor === "yoraito";
}
