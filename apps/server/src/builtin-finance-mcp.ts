import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { isYoraitoBuild } from "./yoraito-local-only.js";

export const FINANCE_MCP_NAME = "yoraito-finance";

export type BuiltinFinanceMcp = {
  name: typeof FINANCE_MCP_NAME;
  config: Record<string, unknown>;
};

type Env = Record<string, string | undefined>;

/**
 * The data tools load DuckDB, which the installer ships in `duckdb-runtime` beside the server file. The server
 * cannot find it by itself, so tell it where it is. The location comes from the server path, so any install
 * layout works. When there is no such folder (a dev checkout), the server resolves DuckDB the normal way.
 */
function duckdbRuntimeEnvironment(serverPath: string, env: Env): Record<string, string> {
  const runtimeDir = join(dirname(serverPath), "duckdb-runtime");
  const modulePath = join(runtimeDir, "node_modules", "@duckdb", "node-api", "lib", "index.js");
  if (!existsSync(modulePath)) return {};
  return {
    NODE_PATH: [runtimeDir, env.NODE_PATH].filter(Boolean).join(delimiter),
    YORAITO_DUCKDB_MODULE_PATH: modulePath,
  };
}

/**
 * Where the finance server keeps flows, runs, the audit ledger and data, and who is acting. The desktop sets these
 * in its own environment, but the engine passes its child processes only a short allow-list of variables, so the
 * server the engine starts never saw them: flows frozen in chat lived in memory only, runs and the ledger were not
 * recorded ("No ledger is configured"), and data landed in whatever folder the chat was in. Name them here so they
 * reach the server.
 *
 * Deliberately not passed: the actor's signing key, the evidence-pack signing folder and YORAITO_EXTRA_TOOLS (the
 * scripted-run switch that exposes journal approval). The process the engine starts is not given secrets or
 * privileged switches it does not need. Also not passed: YORAITO_MODEL_SURFACE. The desktop sets it to
 * "flow-analysis", which would shrink the agent's finance tools to flows and analysis only. That variable has never
 * reached this server, so passing it now would silently remove tools the agent has today.
 */
export const FINANCE_SERVER_ENV_KEYS = [
  "YORAITO_FLOW_DIR",
  "YORAITO_RUN_DIR",
  "YORAITO_RUN_STATE_DIR",
  "YORAITO_APPROVAL_DIR",
  "YORAITO_JOURNAL_APPROVAL_DIR",
  "YORAITO_LEDGER_PATH",
  "YORAITO_REPLAY_DIR",
  "YORAITO_DRAFT_DIR",
  "YORAITO_DECISION_DIR",
  "YORAITO_SCHEDULE_DIR",
  "YORAITO_DATA_DIR",
  "YORAITO_ACTOR_ID",
  "YORAITO_ACTOR_NAME",
  "YORAITO_ACTOR_ROLES",
  // Where the installer put the Tally connector. Set by the desktop itself, never by a user setting.
  "YORAITO_TALLY_BUNDLED_COMMAND",
] as const;

function financeServerEnvironment(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of FINANCE_SERVER_ENV_KEYS) {
    const value = env[key]?.trim();
    if (value) out[key] = value;
  }
  return out;
}

/**
 * The finance MCP is shipped with YoraitoWork, not added through Settings.
 * The desktop sets YORAITO_FINANCE_MCP_SERVER to the bundled or dev path.
 * User config with the same name still wins because callers merge this first.
 */
export function builtinFinanceMcp(env: Env = process.env): BuiltinFinanceMcp | null {
  const serverPath = env.YORAITO_FINANCE_MCP_SERVER?.trim();
  if (!serverPath || !existsSync(serverPath)) return null;

  const explicit = env.YORAITO_FINANCE_MCP_COMMAND?.trim();
  let command: string[];
  if (explicit) {
    try {
      const parsed = JSON.parse(explicit) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((part) => typeof part !== "string")) {
        return null;
      }
      command = parsed as string[];
    } catch {
      return null;
    }
  } else if (env.YORAITO_FINANCE_MCP_RUNTIME === "electron") {
    command = [process.execPath, serverPath];
  } else {
    command = ["bun", serverPath];
  }

  const runtime = env.YORAITO_FINANCE_MCP_RUNTIME === "electron" ? "electron" : "bun";
  const environment = {
    ...(runtime === "electron" ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    ...duckdbRuntimeEnvironment(serverPath, env),
    ...financeServerEnvironment(env),
  };
  return {
    name: FINANCE_MCP_NAME,
    config: {
      type: "local",
      enabled: true,
      command,
      ...(Object.keys(environment).length ? { environment } : {}),
      timeout: 30_000,
    },
  };
}

/**
 * Plain OpenWork never gets the finance MCP: it is added only for the YoraitoWork build
 * (OPENWORK_DESKTOP_DISTRIBUTION=yoraito), whatever else is set in the environment.
 */
export function mergeBuiltinFinanceMcp(
  mcp: Record<string, Record<string, unknown>> = {},
  env: Env = process.env,
): Record<string, Record<string, unknown>> {
  const builtin = isYoraitoBuild(env) ? builtinFinanceMcp(env) : null;
  return {
    ...(builtin ? { [builtin.name]: builtin.config } : {}),
    ...mcp,
  };
}
