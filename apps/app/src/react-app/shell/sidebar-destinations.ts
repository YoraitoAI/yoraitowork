export type SidebarDestinationsInput = {
  /** Desktop, auth check finished, not signed in to OpenWork Cloud. */
  signedOutDesktopSurfaces: boolean;
  automationsEnabled: boolean;
  mcpAppsDashboardEnabled: boolean;
  /** Hide destinations that need an OpenWork Cloud account. */
  hideCloudDestinations: boolean;
  signedIn: boolean;
};

/**
 * Which cloud-backed destinations the sidebar offers. Signed out, they only
 * explain that they need an account, so the local-only build can hide them.
 * Signed in, or with the switch off, the choice is unchanged.
 */
export function sidebarDestinations(input: SidebarDestinationsInput): { dashboard: boolean; automations: boolean } {
  if (input.hideCloudDestinations && !input.signedIn) return { dashboard: false, automations: false };
  return {
    dashboard: input.mcpAppsDashboardEnabled || input.signedOutDesktopSurfaces,
    automations: input.automationsEnabled || input.signedOutDesktopSurfaces,
  };
}
