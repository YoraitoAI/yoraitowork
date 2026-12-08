export const PUBLIC_DESKTOP_DISTRIBUTION = Object.freeze({
  flavor: "public",
  appName: "OpenWork",
  appIdentifier: "com.differentai.openwork",
  protocolScheme: "openwork",
  requireSignin: false,
  requireActivation: false,
  docsUrl: "https://openworklabs.com/docs",
  releasePageUrl: "https://github.com/different-ai/openwork/releases/latest",
  releaseDownloadBaseUrl: "https://github.com/different-ai/openwork/releases/latest/download",
});

export const CLOUD_DESKTOP_DISTRIBUTION = Object.freeze({
  flavor: "cloud",
  appName: "OpenWork Cloud",
  appIdentifier: "com.differentai.openwork",
  protocolScheme: "openwork",
  requireSignin: true,
  requireActivation: false,
  docsUrl: "https://openworklabs.com/docs",
  releasePageUrl: "https://github.com/different-ai/openwork/releases/latest",
  releaseDownloadBaseUrl: "https://github.com/different-ai/openwork/releases/latest/download",
});

export const YORAITO_DESKTOP_DISTRIBUTION = Object.freeze({
  flavor: "yoraito",
  appName: "YoraitoWork",
  appIdentifier: "com.yoraito.work",
  protocolScheme: "yoraitowork",
  requireSignin: false,
  requireActivation: false,
  docsUrl: "https://yoraito.ai",
  releasePageUrl: "https://github.com/YoraitoAI/yoraitowork/releases/latest",
  releaseDownloadBaseUrl: "https://github.com/YoraitoAI/yoraitowork/releases/latest/download",
});

export const ENTERPRISE_DESKTOP_DISTRIBUTION = Object.freeze({
  flavor: "enterprise",
  appName: "OpenWork Enterprise",
  appIdentifier: "com.differentai.openwork",
  protocolScheme: "openwork",
  requireSignin: true,
  requireActivation: true,
  docsUrl: "https://openworklabs.com/docs",
  releasePageUrl: "https://github.com/different-ai/openwork/releases/latest",
  releaseDownloadBaseUrl: "https://github.com/different-ai/openwork/releases/latest/download",
});

function normalizeFlavor(value) {
  const flavor = value?.trim().toLowerCase();
  return flavor === "cloud" || flavor === "enterprise" || flavor === "yoraito" ? flavor : "public";
}

/**
 * Packaged builds trust only electron-builder's immutable package metadata.
 * The environment override exists solely so development and coded evals can
 * exercise the enterprise gate without producing a signed installer.
 */
export function resolveDesktopDistribution({
  isPackaged,
  packageFlavor,
  environmentFlavor,
}) {
  const flavor = normalizeFlavor(
    isPackaged ? packageFlavor : (environmentFlavor || packageFlavor),
  );
  if (flavor === "yoraito") return YORAITO_DESKTOP_DISTRIBUTION;
  if (flavor === "cloud") return CLOUD_DESKTOP_DISTRIBUTION;
  if (flavor === "enterprise") return ENTERPRISE_DESKTOP_DISTRIBUTION;
  return PUBLIC_DESKTOP_DISTRIBUTION;
}

/** The finance tools (finance MCP server and its YORAITO_* environment) belong to the YoraitoWork flavor only. */
export function financeToolsEnabled(distribution) {
  return distribution?.flavor === "yoraito";
}

export function enterpriseActivationComplete(config) {
  if (!config || typeof config !== "object") return false;
  const activation = config.enterpriseActivation;
  return Boolean(
    activation
    && typeof activation === "object"
    && typeof activation.activatedAt === "string"
    && activation.activatedAt.trim()
    && typeof activation.denBaseUrl === "string"
    && activation.denBaseUrl.trim(),
  );
}

export function desktopActivationRequired(distribution, config) {
  const requireActivation = distribution.flavor === "enterprise"
    ? distribution.requireActivation
    : (typeof config?.requireActivation === "boolean"
        ? config.requireActivation
        : distribution.requireActivation);
  return requireActivation && !enterpriseActivationComplete(config);
}

const ENTERPRISE_PREACTIVATION_COMMANDS = new Set([
  "__showContextMenu",
  "__cancelContextMenu",
  "__fetch",
  "appBuildInfo",
  "connectLinkAccept",
  "connectLinkVerify",
  "getDesktopBootstrapConfig",
  "setDesktopBootstrapConfig",
]);

export function enterprisePreactivationCommandAllowed(command) {
  return ENTERPRISE_PREACTIVATION_COMMANDS.has(command);
}
