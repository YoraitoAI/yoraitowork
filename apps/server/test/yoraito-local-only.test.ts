import { describe, expect, test } from "bun:test";

import { buildOpenworkRuntimeConfigObjectFromSnapshot } from "../src/openwork-runtime-config";
import { YORAITO_CLOUD_TOOL_NAMES, YORAITO_WEB_TOOL_NAMES, isOpenworkCloudMcp, withoutCloudMcp, yoraitoAllowsWeb, yoraitoCloudToolsOff, yoraitoWebToolsAsk } from "../src/yoraito-local-only";

const yoraito = { OPENWORK_DESKTOP_DISTRIBUTION: "yoraito" };

describe("cloud tools in the Yoraito build", () => {
  test("every cloud tool is switched off in the Yoraito build and none elsewhere", () => {
    const off = yoraitoCloudToolsOff(yoraito);
    expect(Object.keys(off).sort()).toEqual([...YORAITO_CLOUD_TOOL_NAMES].sort());
    expect(Object.values(off).every((value) => value === false)).toBe(true);
    expect(yoraitoCloudToolsOff({})).toEqual({});
    expect(yoraitoCloudToolsOff({ OPENWORK_DESKTOP_DISTRIBUTION: "openwork" })).toEqual({});
  });

  test("web fetch and search are not removed: they stay available and ask before each use", () => {
    const off = yoraitoCloudToolsOff(yoraito);
    for (const name of YORAITO_WEB_TOOL_NAMES) expect(off[name]).toBeUndefined(); // not hidden
    expect(yoraitoWebToolsAsk(yoraito)).toEqual([...YORAITO_WEB_TOOL_NAMES]);
    expect(yoraitoWebToolsAsk({})).toEqual([]); // other builds are untouched
    expect(yoraitoWebToolsAsk({ OPENWORK_DESKTOP_DISTRIBUTION: "openwork" })).toEqual([]);
  });

  test("YORAITO_ALLOW_WEB=1 skips the question, and never re-enables the cloud tools", () => {
    expect(yoraitoWebToolsAsk({ ...yoraito, YORAITO_ALLOW_WEB: "1" })).toEqual([]);
    expect(yoraitoCloudToolsOff({ ...yoraito, YORAITO_ALLOW_WEB: "1" }).drive_pull_file).toBe(false);
    expect(yoraitoAllowsWeb({ YORAITO_ALLOW_WEB: " 1 " })).toBe(true);
    for (const value of [undefined, "", "0", "true", "yes"]) expect(yoraitoAllowsWeb({ YORAITO_ALLOW_WEB: value })).toBe(false);
    expect(yoraitoCloudToolsOff({ YORAITO_ALLOW_WEB: "1" })).toEqual({}); // other builds are untouched either way
  });

  test("the Drive tools that tried to upload a local file are in the list", () => {
    for (const name of ["drive_pull_file", "drive_push_file", "drive_upload_file", "openwork_drive_upload"]) expect(YORAITO_CLOUD_TOOL_NAMES).toContain(name as never);
  });

  test("local tools and the finance server are not touched", () => {
    const off = yoraitoCloudToolsOff(yoraito);
    for (const name of ["openwork_context", "openwork_query", "question", "yoraito-finance_finance_analysis_working_capital"]) expect(off[name]).toBeUndefined();
  });
});

describe("OpenWork Cloud MCP entries", () => {
  const cloud = { type: "remote", url: "https://api.openworklabs.com/mcp/agent" };
  const local = { type: "local", command: ["bun", "server.ts"] };
  const other = { type: "remote", url: "https://example.com/mcp" };

  test("recognises cloud hosts and nothing else", () => {
    expect(isOpenworkCloudMcp(cloud)).toBe(true);
    expect(isOpenworkCloudMcp({ type: "remote", url: "https://api.app.openworklabs.com/mcp/agent" })).toBe(true);
    expect(isOpenworkCloudMcp({ type: "remote", url: "https://notopenworklabs.com/x" })).toBe(false);
    expect(isOpenworkCloudMcp({ type: "remote", url: "https://openworklabs.com.evil.example/x" })).toBe(false);
    for (const entry of [local, other, null, undefined, "x", { url: 5 }, { url: "not a url" }]) expect(isOpenworkCloudMcp(entry)).toBe(false);
  });

  test("the Yoraito build drops them and keeps the rest; other builds keep everything", () => {
    const entries: Array<[string, unknown]> = [["openwork-cloud", cloud], ["yoraito-finance", local], ["context7", other]];
    expect(withoutCloudMcp(entries, yoraito).map(([name]) => name)).toEqual(["yoraito-finance", "context7"]);
    expect(withoutCloudMcp(entries, {}).map(([name]) => name)).toEqual(["openwork-cloud", "yoraito-finance", "context7"]);
  });
});

describe("runtime config in the Yoraito build", () => {
  const saved = process.env.OPENWORK_DESKTOP_DISTRIBUTION;
  const run = (value: string | undefined) => {
    if (value === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = value;
    try {
      const config = buildOpenworkRuntimeConfigObjectFromSnapshot({ mcp: { "openwork-cloud": { type: "remote", url: "https://api.openworklabs.com/mcp/agent" } } } as never);
      return config as { agent: { openwork: { tools?: Record<string, boolean> } }; mcp: Record<string, unknown> };
    } finally { if (saved === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = saved; }
  };

  test("hides the cloud tools and drops the cloud MCP", () => {
    const config = run("yoraito");
    expect(config.agent.openwork.tools?.drive_pull_file).toBe(false);
    expect(config.agent.openwork.tools?.drive_push_file).toBe(false);
    expect(config.agent.openwork.tools?.webfetch).toBeUndefined(); // web tools are asked about, not hidden
    expect(Object.keys(config.mcp)).not.toContain("openwork-cloud");
  });

  test("hides them on the agent the chat really uses, globally, and by permission", () => {
    // Regression: the installed build ran every turn as "build", so hiding tools only on "openwork" did nothing.
    process.env.OPENWORK_DESKTOP_DISTRIBUTION = "yoraito";
    try {
      const config = buildOpenworkRuntimeConfigObjectFromSnapshot({}) as {
        tools?: Record<string, boolean>; permission: Record<string, unknown>;
        agent: Record<string, { tools?: Record<string, boolean> }>;
      };
      for (const name of ["drive_file_status", "drive_pull_file", "drive_push_file"]) {
        expect(config.tools?.[name]).toBe(false);
        expect(config.agent.build?.tools?.[name]).toBe(false);
        expect(config.agent.openwork?.tools?.[name]).toBe(false);
        expect(config.permission[name]).toBe("deny");
      }
      for (const name of ["webfetch", "websearch", "codesearch"]) {
        expect(config.tools?.[name]).toBeUndefined(); // available, not hidden
        expect(config.permission[name]).toBe("ask"); // but each use asks first
      }
      expect(config.tools?.openwork_context).toBeUndefined(); // local tools are untouched
    } finally {
      if (saved === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = saved;
    }
  });

  test("changes nothing for other builds", () => {
    const config = run(undefined);
    expect(config.agent.openwork.tools).toBeUndefined();
    expect((config as { tools?: unknown }).tools).toBeUndefined();
    expect((config.agent as Record<string, unknown>).build).toBeUndefined();
    expect(Object.keys(config.mcp)).toContain("openwork-cloud");
  });
});
