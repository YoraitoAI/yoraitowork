import nodePath, { type PlatformPath } from "node:path";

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
const SHARED_STATE_MARKERS = ["/.local/share/opencode", "/.config/openwork"];

/**
 * `pathApi` is injectable so the Windows rules can be tested from any OS
 * (pass `path.win32`); production always uses the host's own `path`.
 */
export function assertYoraitoIsolationEnv(env: NodeJS.ProcessEnv = process.env, pathApi: PlatformPath = nodePath): void {
  if (env.OPENWORK_DESKTOP_DISTRIBUTION !== "yoraito") return;
  const root = env.OPENWORK_ELECTRON_USERDATA?.trim();
  if (!root || !pathApi.isAbsolute(root)) {
    throw new Error("YoraitoWork isolation failed: OPENWORK_ELECTRON_USERDATA is missing.");
  }
  // Windows paths use backslashes; normalise so the markers match there too.
  const engineDb = env.OPENCODE_DB?.replaceAll("\\", "/");
  if (engineDb && SHARED_STATE_MARKERS.some((marker) => engineDb.includes(marker))) {
    throw new Error("YoraitoWork isolation failed: OPENCODE_DB points at shared OpenWork state.");
  }
  for (const key of REQUIRED) {
    const value = env[key]?.trim();
    if (!value || !pathApi.isAbsolute(value)) {
      throw new Error(`YoraitoWork isolation failed: ${key} is missing or not absolute.`);
    }
    const path = pathApi.relative(pathApi.resolve(root), pathApi.resolve(value));
    // Outside the root means "..", "../x", or (on Windows, another drive) an absolute result.
    // A folder merely named "..cache" inside the root is fine.
    const escapes = path === "" || path === ".." || path.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(path);
    if (escapes) {
      throw new Error(`YoraitoWork isolation failed: ${key} escapes the app data root.`);
    }
  }
}
