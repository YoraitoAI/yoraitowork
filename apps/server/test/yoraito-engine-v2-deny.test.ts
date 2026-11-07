import { afterEach, describe, expect, test } from "bun:test";

import { renderOpencodeV2Config } from "../src/managed-opencode-v2";
import { YORAITO_CLOUD_TOOL_NAMES, YORAITO_WEB_TOOL_NAMES, yoraitoEngineConfigContent, yoraitoEngineDenyRules } from "../src/yoraito-local-only";

type Rule = { action: string; resource: string; effect: string };
const saved = process.env.OPENWORK_DESKTOP_DISTRIBUTION;
afterEach(() => { if (saved === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = saved; });

/** The file the v2 engine actually reads. Regression: the earlier fixes changed the runtime config, which this engine ignores. */
const render = (distribution: string | undefined, extra: Partial<Parameters<typeof renderOpencodeV2Config>[0]> = {}) => {
  if (distribution === undefined) delete process.env.OPENWORK_DESKTOP_DISTRIBUTION; else process.env.OPENWORK_DESKTOP_DISTRIBUTION = distribution;
  return renderOpencodeV2Config({ providers: [], skills: [], ...extra }) as { permissions?: Rule[] };
};

describe("the v2 engine's own config in the Yoraito build", () => {
  test("denies every cloud and web tool by name", () => {
    const rules = render("yoraito").permissions ?? [];
    for (const name of [...YORAITO_CLOUD_TOOL_NAMES, ...YORAITO_WEB_TOOL_NAMES]) {
      expect(rules.find((rule) => rule.action === name)).toEqual({ action: name, resource: "*", effect: "deny" });
    }
  });

  test("the denials come last, so an earlier 'ask' for the same tool cannot lift them (the engine applies the last match)", () => {
    const rules = render("yoraito", { contextTools: true, contextPluginDirectory: "/tmp/context" } as never).permissions ?? [];
    for (const name of ["drive_pull_file", "drive_push_file", "drive_upload_file", "webfetch"]) {
      const matches = rules.map((rule, index) => ({ rule, index })).filter((entry) => entry.rule.action === name);
      expect(matches.at(-1)?.rule.effect).toBe("deny");
    }
    const firstDeny = rules.findIndex((rule) => rule.effect === "deny");
    expect(rules.slice(firstDeny).every((rule) => rule.effect === "deny")).toBe(true);
  });

  test("a managed policy rule passed in cannot come after the denials", () => {
    const rules = render("yoraito", { permissions: [{ action: "webfetch", resource: "*", effect: "allow" }] }).permissions ?? [];
    expect(rules.filter((rule) => rule.action === "webfetch").at(-1)?.effect).toBe("deny");
  });

  test("local tools are never denied", () => {
    const actions = (render("yoraito").permissions ?? []).map((rule) => rule.action);
    for (const name of ["openwork_context", "openwork_query", "openwork_execute", "question", "read", "edit"]) expect(actions).not.toContain(name);
  });

  test("YORAITO_ALLOW_WEB=1 lifts only the web tools, never the cloud ones", () => {
    const keep = process.env.YORAITO_ALLOW_WEB;
    process.env.YORAITO_ALLOW_WEB = "1";
    try {
      const actions = (render("yoraito").permissions ?? []).map((rule) => rule.action);
      expect(actions).not.toContain("webfetch");
      expect(actions).toContain("drive_pull_file");
    } finally { if (keep === undefined) delete process.env.YORAITO_ALLOW_WEB; else process.env.YORAITO_ALLOW_WEB = keep; }
  });
});

describe("other builds", () => {
  test("get no deny rules from this change", () => {
    expect(render(undefined).permissions).toBeUndefined();
    expect(render("openwork").permissions).toBeUndefined();
    expect(yoraitoEngineDenyRules({})).toEqual([]);
  });
});

describe("the denials as inline engine config, which a project's own config cannot override", () => {
  test("carries every denial, as the engine reads them", () => {
    const content = yoraitoEngineConfigContent({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito" });
    expect(content).toBeDefined();
    const parsed = JSON.parse(content ?? "{}") as { permissions?: Rule[] };
    expect(parsed.permissions).toEqual(yoraitoEngineDenyRules({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito" }));
    for (const name of [...YORAITO_CLOUD_TOOL_NAMES, ...YORAITO_WEB_TOOL_NAMES]) {
      expect(parsed.permissions?.some((rule) => rule.action === name && rule.effect === "deny")).toBe(true);
    }
  });

  test("is absent outside the Yoraito build, so other builds are unchanged", () => {
    expect(yoraitoEngineConfigContent({ OPENWORK_DESKTOP_DISTRIBUTION: "public" })).toBeUndefined();
    expect(yoraitoEngineConfigContent({})).toBeUndefined();
  });

  test("turning the web tools on with YORAITO_ALLOW_WEB leaves webfetch out of the denials", () => {
    const parsed = JSON.parse(yoraitoEngineConfigContent({ OPENWORK_DESKTOP_DISTRIBUTION: "yoraito", YORAITO_ALLOW_WEB: "1" }) ?? "{}") as { permissions?: Rule[] };
    expect(parsed.permissions?.some((rule) => rule.action === "webfetch")).toBe(false);
  });
});
