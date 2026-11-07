type Env = Record<string, string | undefined>;

/**
 * YoraitoWork is a local-only product: no OpenWork Cloud login, and files stay on the computer
 * (docs/yoraito/ARCHITECTURE.md). OpenWork's cloud-backed tools are still registered with the engine,
 * so a model can see them and try them. In testing it asked to load a LOCAL workbook and called
 * `drive_pull_file`, then `drive_push_file` and a Drive upload, which aim to move a local file toward
 * OpenWork Cloud. The approval guard stopped the upload, but the tools should not be offered at all.
 *
 * These apply only to the YoraitoWork build. They restore the documented behaviour, so there is no flag.
 */
export const YORAITO_CLOUD_TOOL_NAMES = [
  "drive_pull_file",
  "drive_file_status",
  "drive_push_file",
  "drive_upload_file",
  "openwork_drive_upload",
  "openwork_gmail_draft",
  "openwork_outlook_draft",
  "gmail_create_draft_with_attachments",
  "openwork_gateway",
  "search_capabilities",
  "execute_capability",
] as const;

/**
 * The engine's web tools. `webfetch` fetches any URL the model names, so anything in a document the agent reads
 * (balances, names) can leave the computer in a URL or query string; a document with hidden instructions can ask
 * for exactly that. Live test: `webfetch` fetched example.com and an `?note=...` URL carrying data succeeded.
 * Off in the Yoraito build unless the person turns them on with YORAITO_ALLOW_WEB=1.
 */
export const YORAITO_WEB_TOOL_NAMES = ["webfetch", "websearch", "codesearch"] as const;

export function yoraitoAllowsWeb(env: Env = process.env): boolean {
  return env.YORAITO_ALLOW_WEB?.trim() === "1";
}

/** Hosts that belong to OpenWork Cloud. A remote MCP server on one of these needs a cloud login Yoraito never has. */
const OPENWORK_CLOUD_HOST = /(^|\.)openworklabs\.com$/i;

export function isYoraitoBuild(env: Env = process.env): boolean {
  return env.OPENWORK_DESKTOP_DISTRIBUTION === "yoraito";
}

/** The `tools` map that hides the cloud tools (and, unless allowed, the web tools) from the main agent. Empty outside the Yoraito build. */
export function yoraitoCloudToolsOff(env: Env = process.env): Record<string, false> {
  if (!isYoraitoBuild(env)) return {};
  const names = [...YORAITO_CLOUD_TOOL_NAMES, ...(yoraitoAllowsWeb(env) ? [] : YORAITO_WEB_TOOL_NAMES)];
  return Object.fromEntries(names.map((name) => [name, false as const]));
}

/** True for a remote MCP entry that points at OpenWork Cloud. */
export function isOpenworkCloudMcp(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const url = (entry as { url?: unknown }).url;
  if (typeof url !== "string") return false;
  try {
    return OPENWORK_CLOUD_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Drop OpenWork Cloud MCP entries in the Yoraito build; leave every other entry, and every entry elsewhere, alone. */
export function withoutCloudMcp<T>(entries: Array<[string, T]>, env: Env = process.env): Array<[string, T]> {
  if (!isYoraitoBuild(env)) return entries;
  return entries.filter(([, entry]) => !isOpenworkCloudMcp(entry));
}

/**
 * Rules for the OpenCode v2 engine, which is the engine the Yoraito chat runs on. It reads its OWN config file
 * (providers, plugins, permissions, skills) and ignores the `tools` and `agent` blocks of the runtime config, so
 * hiding tools there did nothing: in two installed builds a model still called drive_file_status and webfetch.
 * The engine applies the last matching permission rule and allows anything unlisted, so these deny rules go last.
 */
export function yoraitoEngineDenyRules(env: Env = process.env): Array<{ action: string; resource: string; effect: "deny" }> {
  return Object.keys(yoraitoCloudToolsOff(env)).map((action) => ({ action, resource: "*", effect: "deny" as const }));
}

/**
 * The same denials as inline engine config (OPENCODE_CONFIG_CONTENT), which the engine applies after every
 * file: the generated config, and a project's own `opencode.json` or `.opencode/opencode.json`. Without this, a
 * workspace whose project config says `"permission": "allow"` (this repository's own does) turns every denial in
 * the generated config back on. Tested against the installed engine: with the project file present `webfetch`
 * ran; with these rules passed inline it was not offered. Undefined outside the Yoraito build.
 */
export function yoraitoEngineConfigContent(env: Env = process.env): string | undefined {
  const permissions = yoraitoEngineDenyRules(env);
  return permissions.length ? JSON.stringify({ permissions }) : undefined;
}
