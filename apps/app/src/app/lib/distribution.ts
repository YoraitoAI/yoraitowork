import { readDesktopDistributionInfo } from "./desktop";

/** The packaged YoraitoWork app must not surface OpenWork Cloud sign-in. */
export function isYoraitoDistribution(): boolean {
  return readDesktopDistributionInfo().flavor === "yoraito";
}

/** A local on/off preference. A person's own choice wins; with none, the YoraitoWork build has it on and every other build has it off. */
export function localFlag(preference: boolean | undefined): boolean {
  return preference ?? isYoraitoDistribution();
}
