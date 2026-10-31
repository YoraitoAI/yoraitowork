import { isAbsolute, relative, resolve } from "node:path";

const REQUIRED = [
  "OPENWORK_SERVER_CONFIG",
  "OPENWORK_ENV_STORE",
  "OPENWORK_DATA_DIR",
  "OPENCODE_DB",
  "OPENCODE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
] as const;

/**
 * Fail closed if a YoraitoWork build starts without its own state paths.
 * OpenWork builds are untouched because the flavor is absent.
 */
export function assertYoraitoIsolationEnv(env: NodeJS.ProcessEnv = process.env): void {
  if (env.OPENWORK_DESKTOP_DISTRIBUTION !== "yoraito") return;
  const root = env.OPENWORK_ELECTRON_USERDATA?.trim();
  if (!root || !isAbsolute(root)) {
    throw new Error("YoraitoWork isolation failed: OPENWORK_ELECTRON_USERDATA is missing.");
  }
  if (env.OPENCODE_DB?.includes("/.local/share/opencode") || env.OPENCODE_DB?.includes("/.config/openwork")) {
    throw new Error("YoraitoWork isolation failed: OPENCODE_DB points at shared OpenWork state.");
  }
  for (const key of REQUIRED) {
    const value = env[key]?.trim();
    if (!value || !isAbsolute(value)) {
      throw new Error(`YoraitoWork isolation failed: ${key} is missing or not absolute.`);
    }
    const path = relative(resolve(root), resolve(value));
    if (path === "" || path.startsWith("..")) {
      throw new Error(`YoraitoWork isolation failed: ${key} escapes the app data root.`);
    }
  }
}
