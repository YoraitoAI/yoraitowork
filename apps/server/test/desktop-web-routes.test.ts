import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { ApiError } from "../src/errors";
import { desktopWebCommandScopes, registerDesktopCommandRoutes } from "../src/routes/desktop-web";
import { addRoute, matchRoute, type RequestContext, type Route } from "../src/routes/registry";
import type { ServerConfig, TokenScope } from "../src/types";

function rank(scope: TokenScope): number {
  return scope === "viewer" ? 1 : scope === "collaborator" ? 2 : 3;
}
const requireClientScope = (ctx: RequestContext, required: TokenScope) => {
  if (!ctx.actor?.scope || rank(ctx.actor.scope) < rank(required)) throw new ApiError(403, "forbidden", "Insufficient token scope");
};

/** The desktop routes over stand-ins for the server's own workspace routes, which record what they were sent. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-web-desktop-"));
  const workspace = join(dir, "Clients");
  const outside = join(dir, "elsewhere");
  mkdirSync(join(workspace, "Sep 2026"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(workspace, "Sep 2026", "summary.csv"), "account,amount\n1000,25\n");
  writeFileSync(join(outside, "secret.txt"), "not yours");
  const config = { readOnly: false, workspaces: [{ id: "w1", name: "Clients", path: workspace, preset: "", workspaceType: "local" }], authorizedRoots: [] } as unknown as ServerConfig;
  const seen: string[] = [];
  const policyChecked: string[] = [];
  const skills = new Map<string, string>([["close-checklist", "# Close\n"]]);
  const routes: Route[] = [];
  const json = (data: unknown, status = 200) => Response.json(data, { status });

  addRoute(routes, "GET", "/workspace/:id/opencode-config", "client", async (ctx) => {
    seen.push(`GET config ${ctx.params.id} ${ctx.url.searchParams.get("scope")} as ${ctx.actor?.scope}`);
    return json({ path: join(workspace, "opencode.jsonc"), exists: true, content: "{}" });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-config", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const body = await ctx.request.json() as { scope: string; content: string };
    seen.push(`POST config ${ctx.params.id} ${body.scope} ${body.content}`);
    return json({ path: join(workspace, "opencode.jsonc") });
  });
  // Like the server's list, this one also has a skill from a folder above the workspace.
  addRoute(routes, "GET", "/workspace/:id/skills", "client", async () =>
    json({ items: [
      ...[...skills.keys()].map((name) => ({ name, path: join(workspace, ".opencode", "skills", name, "SKILL.md"), description: "", scope: "project" })),
      { name: "recordly", path: join(dir, ".claude", "skills", "recordly", "SKILL.md"), description: "", scope: "project" },
    ] }));
  addRoute(routes, "GET", "/workspace/:id/skills/:name", "client", async (ctx) => {
    const content = skills.get(ctx.params.name);
    if (content === undefined) throw new ApiError(404, "skill_not_found", "Skill not found");
    return json({ item: { name: ctx.params.name, path: join(workspace, ".opencode", "skills", ctx.params.name, "SKILL.md") }, content });
  });
  addRoute(routes, "POST", "/workspace/:id/skills", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const body = await ctx.request.json() as { name: string; content: string };
    skills.set(body.name, body.content);
    seen.push(`POST skill ${body.name}`);
    return json({ name: body.name, path: join(workspace, ".opencode", "skills", body.name, "SKILL.md") });
  });
  addRoute(routes, "DELETE", "/workspace/:id/skills/:name", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    if (!skills.delete(ctx.params.name)) throw new ApiError(404, "skill_not_found", "Skill not found");
    return json({ path: "" });
  });
  addRoute(routes, "POST", "/finance/command/:command", "client", async (ctx) => {
    const body = await ctx.request.json() as { args: unknown[] };
    seen.push(`finance ${ctx.params.command} ${JSON.stringify(body.args)}`);
    return json({ result: { flows: [] } });
  });

  registerDesktopCommandRoutes({
    routes,
    config,
    serverVersion: "9.9.9",
    jsonResponse: json,
    readJsonBody: (request) => request.json(),
    requireClientScope,
    assertRequest: async (_request, path) => { policyChecked.push(path); },
    env: { OPENWORK_GIT_SHA: "abc123" },
  });

  async function call(method: string, path: string, options: { scope?: TokenScope; body?: unknown } = {}) {
    const url = new URL(`http://127.0.0.1${path}`);
    const route = matchRoute(routes, method, url.pathname);
    if (!route) return { status: 404, body: null as any, headers: new Headers() };
    const request = new Request(url, {
      method,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      headers: { authorization: "Bearer t" },
    });
    const ctx = { request, url, params: route.params, config, actor: { type: "remote", scope: options.scope ?? "owner" } } as unknown as RequestContext;
    try {
      const response = await route.handler(ctx);
      const isJson = (response.headers.get("content-type") ?? "").includes("json");
      return { status: response.status, body: (isJson ? await response.json() : await response.text()) as any, headers: response.headers };
    } catch (error) {
      if (error instanceof ApiError) return { status: error.status, body: { code: error.code, message: error.message } as any, headers: new Headers() };
      throw error;
    }
  }
  const command = (name: string, args: unknown[], scope?: TokenScope) =>
    call("POST", `/desktop/command/${name}`, { body: { args }, scope });
  return { workspace, outside, seen, policyChecked, skills, call, command };
}

describe("web version: desktop commands over HTTP", () => {
  test("a command that needs the desktop app is answered not_available", async () => {
    const { command } = setup();
    for (const name of ["computerSnapshot", "pickDirectory", "engineStart", "desktopIntegrationInstall", "__openWithApp"]) {
      const answer = await command(name, [], "owner");
      expect(answer.status).toBe(501);
      expect(answer.body).toMatchObject({ code: "not_available", command: name });
    }
  });

  test("the table lists only commands the server can answer, each with the scope it needs", () => {
    expect(desktopWebCommandScopes()).toEqual({
      appBuildInfo: "viewer",
      readOpencodeConfig: "viewer",
      writeOpencodeConfig: "collaborator",
      listLocalSkills: "viewer",
      readLocalSkill: "viewer",
      writeLocalSkill: "collaborator",
      installSkillTemplate: "collaborator",
      uninstallSkill: "collaborator",
    });
  });

  test("build info comes from the server", async () => {
    const { command } = setup();
    const answer = await command("appBuildInfo", [], "viewer");
    expect(answer.status).toBe(200);
    expect(answer.body.result).toEqual({ version: "9.9.9", gitSha: "abc123", buildEpoch: null, openworkDevMode: false });
  });

  test("config calls name a folder; it becomes the workspace it belongs to, and the policy check runs on that route", async () => {
    const { command, seen, workspace, policyChecked } = setup();
    const read = await command("readOpencodeConfig", ["project", workspace], "viewer");
    expect(read.body.result).toMatchObject({ exists: true, content: "{}" });
    expect(seen).toContain("GET config w1 project as viewer");
    expect(policyChecked).toContain("/workspace/w1/opencode-config");

    expect((await command("writeOpencodeConfig", ["project", workspace, "{\"a\":1}"], "viewer")).status).toBe(403);
    const write = await command("writeOpencodeConfig", ["project", workspace, "{\"a\":1}"], "collaborator");
    expect(write.body.result).toMatchObject({ ok: true });
    expect(seen).toContain("POST config w1 project {\"a\":1}");

    const unknown = await command("readOpencodeConfig", ["project", join(workspace, "..", "elsewhere")], "owner");
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("workspace_not_found");
  });

  test("skills are listed, read, written, installed and removed through the workspace's skill routes", async () => {
    const { command, workspace, skills } = setup();
    const listed = await command("listLocalSkills", [workspace], "viewer");
    // Only the workspace folder's own skills, as the desktop lists them.
    expect(listed.body.result.map((item: { name: string }) => item.name)).toEqual(["close-checklist"]);
    expect((await command("readLocalSkill", [workspace, "close-checklist"], "viewer")).body.result.content).toBe("# Close\n");
    expect((await command("readLocalSkill", [workspace, "recordly"], "viewer")).status).toBe(404);
    expect((await command("writeLocalSkill", [workspace, "recordly", "x"], "collaborator")).body.result.ok).toBe(false);

    expect((await command("writeLocalSkill", [workspace, "missing", "x"], "collaborator")).body.result).toMatchObject({ ok: false, stderr: "Skill not found" });
    expect((await command("writeLocalSkill", [workspace, "close-checklist", "# Close v2"], "collaborator")).body.result.ok).toBe(true);
    expect(skills.get("close-checklist")).toBe("# Close v2\n");

    const again = await command("installSkillTemplate", [workspace, "close-checklist", "# T", {}], "collaborator");
    expect(again.body.result.ok).toBe(false);
    expect(again.body.result.stderr).toContain("already exists");
    expect((await command("installSkillTemplate", [workspace, "bank-rec", "# Bank rec\n"], "collaborator")).body.result.ok).toBe(true);
    expect(skills.get("bank-rec")).toBe("# Bank rec\n");

    expect((await command("uninstallSkill", [workspace, "bank-rec"], "viewer")).status).toBe(403);
    expect((await command("uninstallSkill", [workspace, "bank-rec"], "collaborator")).body.result.ok).toBe(true);
    expect((await command("uninstallSkill", [workspace, "bank-rec"], "collaborator")).body.result.ok).toBe(false);
  });

  test("finance commands go to the Flows workbench's own table", async () => {
    const { command, seen } = setup();
    const answer = await command("financeFlowList", [{ client: "Ambu" }], "viewer");
    expect(answer.body.result).toEqual({ flows: [] });
    expect(seen).toContain("finance financeFlowList [{\"client\":\"Ambu\"}]");
  });

  test("open and show-in-folder become a download, only for files inside the workspaces", async () => {
    const { call, workspace, outside } = setup();
    const file = join(workspace, "Sep 2026", "summary.csv");
    const ok = await call("GET", `/desktop/file?path=${encodeURIComponent(file)}`, { scope: "viewer" });
    expect(ok.status).toBe(200);
    expect(ok.body).toBe("account,amount\n1000,25\n");
    expect(ok.headers.get("content-disposition")).toContain("summary.csv");

    const escape = await call("GET", `/desktop/file?path=${encodeURIComponent(join(workspace, "..", "elsewhere", "secret.txt"))}`);
    expect(escape.status).toBe(403);
    expect((await call("GET", `/desktop/file?path=${encodeURIComponent(join(outside, "secret.txt"))}`)).status).toBe(403);
    expect((await call("GET", `/desktop/file?path=${encodeURIComponent(join(workspace, "Sep 2026"))}`)).status).toBe(400);
    expect((await call("GET", "/desktop/file?path=relative.csv")).status).toBe(400);
    expect((await call("GET", `/desktop/file?path=${encodeURIComponent(join(workspace, "nope.csv"))}`)).status).toBe(404);
  });
});
