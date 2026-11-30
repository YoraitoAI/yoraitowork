import path from "node:path";

/**
 * Every persistent path for a standalone YoraitoWork install lives under its
 * own Electron user-data directory. Nothing here may point at OpenWork's
 * ~/.config/openwork, ~/.local/share/opencode, or ~/.config/opencode.
 */
export function yoraitoIsolationEnv(userDataPath) {
  const root = path.resolve(userDataPath);
  const openwork = path.join(root, "openwork");
  const opencode = path.join(root, "opencode");
  const xdg = path.join(root, "xdg");
  return {
    OPENWORK_DESKTOP_DISTRIBUTION: "yoraito",
    // Local-only runtime: no hosted model catalog, session sharing, engine
    // auto-update, binary downloads, or remote automation work.
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_SHARE: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
    OPENWORK_AUTOMATION_RUNNER: "off",
    // OpenWork's free hosted model (inference.openworklabs.com) would send prompts, and the client files in them, to
    // OpenWork's servers. The server sidecar inherits this; the renderer's network policy does not cover it.
    OPENWORK_DISABLE_FREE_INFERENCE: "1",
    OPENWORK_DISABLE_HOSTED_MODELS: "1",
    OPENWORK_ELECTRON_USERDATA: root,
    OPENWORK_SERVER_CONFIG: path.join(openwork, "server.json"),
    OPENWORK_ENV_STORE: path.join(openwork, "env.json"),
    OPENWORK_DATA_DIR: path.join(openwork, "data"),
    OPENWORK_DESKTOP_BOOTSTRAP_PATH: path.join(root, "desktop-bootstrap.json"),
    OPENWORK_DESKTOP_WORKSPACE_STATE_PATH: path.join(root, "openwork-workspaces.json"),
    OPENWORK_SERVER_TOKEN_STORE_PATH: path.join(root, "openwork-server-tokens.json"),
    OPENWORK_SERVER_STATE_PATH: path.join(root, "openwork-server-state.json"),
    OPENWORK_UI_CONTROL_DISCOVERY: path.join(root, "openwork-ui-control.json"),
    OPENCODE_DB: path.join(opencode, "data", "opencode.db"),
    OPENCODE_CONFIG_DIR: path.join(opencode, "config"),
    XDG_CONFIG_HOME: path.join(xdg, "config"),
    XDG_DATA_HOME: path.join(xdg, "data"),
    XDG_CACHE_HOME: path.join(xdg, "cache"),
    XDG_STATE_HOME: path.join(xdg, "state"),
  };
}
