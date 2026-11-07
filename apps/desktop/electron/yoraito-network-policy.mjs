import fs from "node:fs";
import path from "node:path";

/**
 * YoraitoWork is local-only (docs/yoraito/ISOLATION.md), but nothing stopped the app's own window from
 * talking to the internet. Tested in the installed build: from the renderer, fetch() reached example.com and an
 * <img> loaded a Google favicon, and the web-search result list requests
 * https://www.google.com/s2/favicons?domain_url=<the full result URL> for every result, which tells Google
 * which pages the agent looked up.
 *
 * This policy lets the app's windows reach only this computer. It applies to the default session (the app's
 * own windows). The built-in browser pane uses its own session so a person can still browse deliberately.
 * Set YORAITO_ALLOW_NETWORK=1 to turn it off, for debugging.
 */

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const LOCAL_SCHEMES = new Set(["file:", "data:", "blob:", "devtools:", "about:", "chrome:", "chrome-extension:", "chrome-devtools:", "openwork:", "yoraitowork:"]);

/** True when a request stays on this computer. */
export function isLocalRequest(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (LOCAL_SCHEMES.has(url.protocol)) return true;
  if (["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return LOOPBACK.has(url.hostname.toLowerCase());
  return false;
}

export function networkPolicyEnabled(env = process.env) {
  return env.YORAITO_ALLOW_NETWORK?.trim() !== "1";
}

/**
 * Where a blocked request came from, so a blocked feature can be traced to its caller: the kind of request
 * and the origin of the page that made it (scheme and host only, never a path or query). A request with no
 * page behind it was made by the main process.
 * @param {{ resourceType?: string, referrer?: string, webContentsId?: number }} details
 */
export function requestSource(details) {
  let origin = "none";
  try {
    if (details.referrer) origin = new URL(details.referrer).origin;
  } catch {
    origin = "unparseable";
  }
  const from = details.webContentsId === undefined || details.webContentsId === null ? "main-process" : "page";
  return { type: String(details.resourceType || "unknown"), from, origin };
}

/**
 * Build the webRequest handler. `onBlock` gets the host only, never the path or query, which may hold data.
 * @param {{ onBlock?: (host: string, source: { type: string, from: string, origin: string }) => void }} [options]
 */
export function createNetworkPolicyHandler({ onBlock = () => {} } = {}) {
  return (details, callback) => {
    if (isLocalRequest(details.url)) return callback({});
    try {
      onBlock(new URL(details.url).hostname, requestSource(details));
    } catch {
      onBlock("(unparseable)", requestSource(details));
    }
    return callback({ cancel: true });
  };
}

/**
 * Install on a session and keep a hosts-only log of what was blocked, so a blocked feature can be diagnosed.
 * @param {{ webRequest: { onBeforeRequest: (filter: { urls: string[] }, handler: Function) => void } }} targetSession
 * @param {{ env?: NodeJS.ProcessEnv, logDir?: string }} [options]
 */
export function installYoraitoNetworkPolicy(targetSession, { env = process.env, logDir } = {}) {
  if (!networkPolicyEnabled(env)) return { installed: false, blocked: () => [] };
  const seen = new Map();
  const handler = createNetworkPolicyHandler({
    onBlock(host, source) {
      const first = !seen.has(host);
      seen.set(host, (seen.get(host) ?? 0) + 1);
      if (first && logDir) {
        try {
          fs.mkdirSync(logDir, { recursive: true });
          const where = source ? ` ${source.type} from ${source.from} ${source.origin}` : "";
          fs.appendFileSync(path.join(logDir, "blocked-network.log"), `${new Date().toISOString()} ${host}${where}\n`);
        } catch {
          // logging must never break the app
        }
      }
    },
  });
  targetSession.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, handler);
  return { installed: true, blocked: () => [...seen.entries()] };
}
