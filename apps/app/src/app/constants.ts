import type { ModelRef, SuggestedPlugin } from "./types";
import { t } from "../i18n";
import { getDenMcpUrl } from "./lib/den";
import { canonicalMcpServerName } from "./mcp";
import { isYoraitoDistribution } from "./lib/distribution";
import { isWindowsPlatform } from "./utils";
import {
  BUILT_IN_OPENWORK_EXTENSION_MANIFESTS,
  extensionContribution,
  extensionResource,
  isTrustedBuiltInExtension,
  type OpenWorkExtensionManifest,
  type OpenWorkExtensionPlatform,
} from "./extensions";

export const MODEL_PREF_KEY = "openwork.defaultModel";
export const SESSION_MODEL_PREF_KEY = "openwork.sessionModels";
export const THINKING_PREF_KEY = "openwork.showThinking";
export const VARIANT_PREF_KEY = "openwork.modelVariant";
export { LANGUAGE_PREF_KEY } from "../i18n";

export const DEFAULT_MODEL: ModelRef = {
  providerID: "opencode",
  modelID: "big-pickle",
};

export const SUGGESTED_PLUGINS: SuggestedPlugin[] = [];

export type ExtensionKind = "mcp" | "plugin" | "skill" | "ui-control" | "extension";

export type McpDirectoryInfo = {
  id?: string;
  /** Display name shown in the UI. */
  name: string;
  /** Safe server name for opencode.jsonc (alphanumeric, - and _ only). Auto-derived from name if omitted. */
  serverName?: string;
  description: string;
  url?: string;
  type?: "remote" | "local";
  command?: string[];
  oauth: boolean;
  /** Route OAuth through the local OpenWork gateway instead of delegating it to OpenCode. */
  managedOAuth?: boolean;
  /** Identifies MCP entries owned by OpenWork Connect instead of workspace configuration. */
  managedBy?: "openwork-connect";
  oauthConfig?: {
    clientId?: string;
    clientSecret?: string;
    scope?: string;
  };
  /** Extension category for UI grouping. Defaults to "mcp". */
  kind?: ExtensionKind;
  /** Simple Icons slug for brand icon (e.g. "notion", "stripe", "figma"). */
  iconSlug?: string;
  /** Direct icon URL (e.g. local SVG). Takes priority over iconSlug. */
  iconSrc?: string;
  /** Prompt inserted from the composer extension picker. */
  composerPrompt?: string;
  /** Whether OpenWork should show this extension as enabled before user setup. */
  defaultEnabled?: boolean;
  /** Whether OpenWork should hide this extension from the default catalog view. */
  defaultHidden?: boolean;
  /** Whether this extension is still in preview. */
  preview?: boolean;
  /** Normalized extension manifest backing this catalog entry. */
  extensionManifest?: OpenWorkExtensionManifest;
};

function extensionManifestToDirectoryInfo(manifest: OpenWorkExtensionManifest): McpDirectoryInfo {
  const mcpResource = extensionResource(manifest, "mcp");
  return {
    id: manifest.id,
    name: manifest.name,
    serverName: mcpResource?.mcpServerName ?? manifest.id,
    description: manifest.description,
    type: mcpResource?.command ? "local" : undefined,
    command: mcpResource?.command,
    oauth: false,
    kind: "extension",
    iconSlug: manifest.icon?.simpleIconSlug,
    iconSrc: manifest.icon?.src,
    composerPrompt: extensionContribution(manifest, "composer-prompt")?.prompt ?? manifest.composer?.prompt,
    defaultEnabled: manifest.defaultEnabled,
    defaultHidden: manifest.defaultHidden,
    preview: manifest.preview,
    extensionManifest: manifest,
  };
}

export function isBuiltInOpenWorkExtension(entry: Pick<McpDirectoryInfo, "kind" | "extensionManifest">): boolean {
  return entry.kind === "extension" && isTrustedBuiltInExtension(entry.extensionManifest);
}

/** Derive a safe MCP server name from a display name or explicit serverName. */
export function getMcpServerName(entry: McpDirectoryInfo): string {
  if (entry.serverName) return entry.serverName;
  return canonicalMcpServerName(entry.name);
}

const YORAITO_MCP_TOOLS: McpDirectoryInfo[] = [
  {
    name: "Model Diff",
    serverName: "yoraito-model-diff",
    description: "Compare two Excel or CSV models on this computer and show what changed. Requires the yoraito-model-diff-mcp command.",
    type: "local",
    command: ["yoraito-model-diff-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
  {
    id: "yoraito-sync",
    name: "Sync",
    serverName: "yoraito-sync",
    description: "Read the dated copy of a company's books that Yoraito Sync keeps on this computer. Requires the yoraito-sync command; start Sync before the first call.",
    type: "local",
    command: ["yoraito-sync", "mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
];

// The five desktop packs ship a one-file console server in their alpha.2 installers.
// Their command is an installed path, not a PATH name, so the desktop resolves it
// from the registry's discover.win before the MCP config is written.
const YORAITO_WINDOWS_MCP_TOOLS: McpDirectoryInfo[] = [
  {
    id: "yoraito-reporting",
    name: "Reporting",
    serverName: "yoraito-reporting",
    description: "KPIs, variance, statements and board packs from the local reporting lake. Requires the alpha.2 Reporting installer.",
    type: "local",
    command: ["yoraito-reporting-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
  {
    id: "yoraito-tax",
    name: "Tax",
    serverName: "yoraito-tax",
    description: "US individual tax preparation from the local tax data. Requires the alpha.2 Tax installer.",
    type: "local",
    command: ["yoraito-tax-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
  {
    id: "yoraito-recon",
    name: "Recon",
    serverName: "yoraito-recon",
    description: "Match GL, bank, subledger and processor files and review exceptions. Requires the alpha.2 Recon installer.",
    type: "local",
    command: ["yoraito-recon-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
  {
    id: "yoraito-captable",
    name: "Cap Table",
    serverName: "yoraito-captable",
    description: "Equity, grants, vesting, SAFEs, rounds and 409A checks on this computer. Requires the alpha.2 Cap Table installer.",
    type: "local",
    command: ["yoraito-captable-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
  {
    id: "yoraito-expenses",
    name: "Expenses",
    serverName: "yoraito-expenses",
    description: "Read expenses and budgets and record proposals for a person to approve. Requires the alpha.2 Expenses installer and a running Expenses app.",
    type: "local",
    command: ["yoraito-expenses-mcp"],
    oauth: false,
    kind: "mcp",
    iconSrc: "/yoraito-mark.svg",
  },
];

export const MCP_QUICK_CONNECT: McpDirectoryInfo[] = [
  ...(isYoraitoDistribution()
    ? [...YORAITO_MCP_TOOLS, ...(isWindowsPlatform() ? YORAITO_WINDOWS_MCP_TOOLS : [])]
    : []),
  {
    get name() { return t("mcp.quick_connect_notion_title"); },
    serverName: "notion",
    get description() { return t("mcp.quick_connect_notion_desc"); },
    url: "https://mcp.notion.com/mcp",
    type: "remote",
    oauth: true,
    kind: "mcp",
    iconSlug: "notion",
    iconSrc: "/ext-notion.svg",
  },
  {
    get name() { return t("mcp.quick_connect_linear_title"); },
    serverName: "linear",
    get description() { return t("mcp.quick_connect_linear_desc"); },
    url: "https://mcp.linear.app/mcp",
    type: "remote",
    oauth: true,
    kind: "mcp",
    iconSlug: "linear",
    iconSrc: "/ext-linear.svg",
  },
  {
    get name() { return t("mcp.quick_connect_sentry_title"); },
    serverName: "sentry",
    get description() { return t("mcp.quick_connect_sentry_desc"); },
    url: "https://mcp.sentry.dev/mcp",
    type: "remote",
    oauth: true,
    kind: "mcp",
    iconSlug: "sentry",
    iconSrc: "/ext-sentry.svg",
  },
  {
    get name() { return t("mcp.quick_connect_stripe_title"); },
    serverName: "stripe",
    get description() { return t("mcp.quick_connect_stripe_desc"); },
    url: "https://mcp.stripe.com",
    type: "remote",
    oauth: true,
    kind: "mcp",
    iconSlug: "stripe",
    iconSrc: "/ext-stripe.svg",
  },
  {
    get name() { return t("mcp.quick_connect_context7_title"); },
    serverName: "context7",
    get description() { return t("mcp.quick_connect_context7_desc"); },
    url: "https://mcp.context7.com/mcp",
    type: "remote",
    oauth: false,
    kind: "mcp",
    iconSlug: "semanticscholar",
    iconSrc: "/ext-context7.svg",
  },
  {
    get name() { return t("mcp.quick_connect_openwork_cloud_title"); },
    serverName: "openwork-cloud",
    get description() { return t("mcp.quick_connect_openwork_cloud_desc"); },
    get url() {
      // The desktop app connects to the minimal, harness-facing surface
      // (/mcp/agent: search_capabilities + execute_capability only), not the
      // full catalog at bare /mcp. getDenMcpUrl heals stale web-app origins;
      // never at the web app's root (see
      // packages/docs/cloud/run-in-the-cloud/cloud-mcp.mdx).
      try {
        return `${getDenMcpUrl()}/agent`;
      } catch {
        return "https://api.app.openworklabs.com/mcp/agent";
      }
    },
    type: "remote",
    oauth: true,
    managedBy: "openwork-connect",
    kind: "mcp",
    iconSrc: "/openwork-mark.svg",
    // Auto-managed by the signed-in cloud reconciler (syncCloudControlMcp):
    // configured + enabled while signed in to OpenWork Cloud. Hidden from the
    // default catalog; "Show hidden" reveals it.
    defaultHidden: true,
  },
  {
    get name() { return t("mcp.quick_connect_openwork_ui_title"); },
    serverName: "openwork-ui",
    get description() { return t("mcp.quick_connect_openwork_ui_desc"); },
    type: "local",
    // Dev builds replace this with the local checkout path before writing config.
    command: ["npx", "-y", "openwork-ui-mcp"],
    oauth: false,
    kind: "ui-control",
    iconSrc: "/openwork-mark.svg",
    // Internal UI-control surface for agents driving the desktop app. Hidden
    // from the default catalog; "Show hidden" reveals it.
    defaultHidden: true,
  },
  ...BUILT_IN_OPENWORK_EXTENSION_MANIFESTS.map(extensionManifestToDirectoryInfo),
];

export const OPENWORK_EXTENSION_CATALOG = MCP_QUICK_CONNECT.filter((entry) => entry.kind === "extension");

export function resolveOpenWorkExtensionCatalogPlatform(
  platform: "web" | "desktop",
  os?: "macos" | "windows" | "linux",
): OpenWorkExtensionPlatform {
  if (platform === "web") return "web";
  if (os === "macos") return "darwin";
  if (os === "windows") return "windows";
  return "linux";
}

export function filterOpenWorkExtensionCatalogForPlatform<TEntry extends Pick<McpDirectoryInfo, "extensionManifest">>(
  entries: TEntry[],
  platform: OpenWorkExtensionPlatform,
): TEntry[] {
  return entries.filter((entry) => {
    const platforms = entry.extensionManifest?.platform;
    return !platforms || platforms.includes(platform);
  });
}
