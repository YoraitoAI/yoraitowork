import { afterEach, describe, expect, test } from "bun:test";

import { buildOpenworkRuntimeConfigObjectFromSnapshot } from "../src/openwork-runtime-config";
import {
  SMALL_MODEL_DISABLED_BUILTIN_TOOLS,
  smallModelProfileEnabled,
  smallModelProfileTools,
} from "../src/yoraito-small-model-profile";

describe("small-model profile switch", () => {
  test("is off by default", () => {
    expect(smallModelProfileEnabled({})).toBe(false);
    expect(smallModelProfileTools({})).toBeNull();
  });

  test("needs both the Yoraito build and the switch", () => {
    expect(smallModelProfileEnabled({ YORAITO_SMALL_MODEL_PROFILE: "1" })).toBe(false);
    expect(smallModelProfileEnabled({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito" })).toBe(false);
    expect(smallModelProfileEnabled({ OPENWORK_DESKTOP_DISTRIBUTION: "openwork", YORAITO_SMALL_MODEL_PROFILE: "1" })).toBe(false);
    expect(smallModelProfileEnabled({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_SMALL_MODEL_PROFILE: "0" })).toBe(false);
    expect(smallModelProfileEnabled({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_SMALL_MODEL_PROFILE: " 1 " })).toBe(true);
  });

  test("turns every listed built-in tool off and leaves the rest alone", () => {
    const tools = smallModelProfileTools({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_SMALL_MODEL_PROFILE: "1" });
    expect(Object.keys(tools ?? {}).sort()).toEqual([...SMALL_MODEL_DISABLED_BUILTIN_TOOLS].sort());
    expect(Object.values(tools ?? {}).every((value) => value === false)).toBe(true);
    // MCP tools such as the finance server are not named here, so they stay on.
    expect(tools?.["yoraito-finance_finance_analysis_working_capital"]).toBeUndefined();
  });
});

describe("runtime config with the profile", () => {
  const saved = { dist: process.env.OPENWORK_DESKTOP_DISTRIBUTION, profile: process.env.YORAITO_SMALL_MODEL_PROFILE };
  afterEach(() => {
    if (saved.dist === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = saved.dist;
    if (saved.profile === undefined) delete process.env.YORAITO_SMALL_MODEL_PROFILE; else process.env.YORAITO_SMALL_MODEL_PROFILE = saved.profile;
  });

  function mainAgentTools(): unknown {
    const config = buildOpenworkRuntimeConfigObjectFromSnapshot({});
    return (config.agent as Record<string, { tools?: unknown }>).openwork?.tools;
  }

  test("does not change the agent when the profile is off", () => {
    delete process.env.OPENWORK_DESKTOP_DISTRIBUTION;
    delete process.env.YORAITO_SMALL_MODEL_PROFILE;
    expect(mainAgentTools()).toBeUndefined();
  });

  test("disables built-in tools on the main agent when the profile is on", () => {
    process.env.OPENWORK_DESKTOP_DISTRIBUTION = "yoraito";
    process.env.YORAITO_SMALL_MODEL_PROFILE = "1";
    const tools = mainAgentTools() as Record<string, unknown>;
    expect(tools.bash).toBe(false);
    expect(tools.webfetch).toBe(false);
  });
});
