import { existsSync } from "node:fs";

export const FINANCE_MCP_NAME = "yoraito-finance";

export type BuiltinFinanceMcp = {
  name: typeof FINANCE_MCP_NAME;
  config: Record<string, unknown>;
};

type Env = Record<string, string | undefined>;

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
  return {
    name: FINANCE_MCP_NAME,
    config: {
      type: "local",
      enabled: true,
      command,
      ...(runtime === "electron" ? { environment: { ELECTRON_RUN_AS_NODE: "1" } } : {}),
      timeout: 30_000,
    },
  };
}

export function mergeBuiltinFinanceMcp(
  mcp: Record<string, Record<string, unknown>> = {},
  env: Env = process.env,
): Record<string, Record<string, unknown>> {
  const builtin = builtinFinanceMcp(env);
  return {
    ...(builtin ? { [builtin.name]: builtin.config } : {}),
    ...mcp,
  };
}
