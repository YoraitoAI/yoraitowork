import { SMALL_MODEL_DISABLED_BUILTIN_TOOLS, smallModelProfileEnabled } from "./yoraito-small-model-profile.js";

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
 * They stay available, as in OpenWork: each use asks first, showing the URL or the search, so a person decides
 * what leaves the computer. YORAITO_ALLOW_WEB=1 skips the question.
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

/** The `tools` map that hides the OpenWork Cloud tools, which need a login YoraitoWork never has. Empty outside the Yoraito build. */
export function yoraitoCloudToolsOff(env: Env = process.env): Record<string, false> {
  if (!isYoraitoBuild(env)) return {};
  return Object.fromEntries(YORAITO_CLOUD_TOOL_NAMES.map((name) => [name, false as const]));
}

/** The web tools that ask before each use. Empty outside the Yoraito build, and when YORAITO_ALLOW_WEB=1. */
export function yoraitoWebToolsAsk(env: Env = process.env): string[] {
  if (!isYoraitoBuild(env) || yoraitoAllowsWeb(env)) return [];
  return [...YORAITO_WEB_TOOL_NAMES];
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
 * The engine applies the last matching permission rule and allows anything unlisted, so these rules go last: the
 * cloud tools are denied, and the web tools ask.
 */
export type YoraitoEngineRule = { action: string; resource: string; effect: "deny" | "ask" };
export function yoraitoEngineRules(env: Env = process.env): YoraitoEngineRule[] {
  return [
    ...Object.keys(yoraitoCloudToolsOff(env)).map((action) => ({ action, resource: "*", effect: "deny" as const })),
    ...yoraitoWebToolsAsk(env).map((action) => ({ action, resource: "*", effect: "ask" as const })),
    // The small-model profile (YORAITO_SMALL_MODEL_PROFILE=1) hid the built-in tools only through the runtime
    // config's `tools` map, which this engine ignores: on the installed 0.1.0-alpha.9 with the profile on, the
    // engine's config still offered bash, edit and websearch, and qwen2.5:3b answered a working-capital request
    // with a web search instead of the finance tools. Deny them here, last, so they win over the web "ask".
    ...(smallModelProfileEnabled(env)
      ? SMALL_MODEL_DISABLED_BUILTIN_TOOLS.map((action) => ({ action, resource: "*", effect: "deny" as const }))
      : []),
  ];
}

/**
 * The same rules as inline engine config (OPENCODE_CONFIG_CONTENT), which the engine applies after every
 * file: the generated config, and a project's own `opencode.json` or `.opencode/opencode.json`. Without this, a
 * workspace whose project config says `"permission": "allow"` (this repository's own does) turns every rule in
 * the generated config back on. Tested against the installed engine, in a workspace with that project file: a
 * denied tool was not offered, and `webfetch` raised a request showing the URL, waited, ran after "once" and
 * failed after "reject". Undefined outside the Yoraito build.
 */
export function yoraitoEngineConfigContent(env: Env = process.env): string | undefined {
  const permissions = yoraitoEngineRules(env);
  return permissions.length ? JSON.stringify({ permissions }) : undefined;
}
