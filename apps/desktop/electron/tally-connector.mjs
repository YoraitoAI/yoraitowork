import { existsSync } from "node:fs";
import path from "node:path";

/** Where the installer puts the Tally connector, and the program inside it. */
export const TALLY_CONNECTOR_DIR = "tally-connector";
export const TALLY_CONNECTOR_PROGRAM = process.platform === "win32" ? "yoraito-tally-mcp.exe" : "yoraito-tally-mcp";

/**
 * The full path of the Tally connector that ships with the app, or null when this install has none (a
 * development run, or a build made without it). The app sets this itself, so a program named here is
 * approved without anyone having to list it.
 */
export function bundledTallyCommand(resourcesPath, exists = existsSync) {
  if (!resourcesPath) return null;
  const program = path.join(resourcesPath, TALLY_CONNECTOR_DIR, TALLY_CONNECTOR_PROGRAM);
  return exists(program) ? program : null;
}
