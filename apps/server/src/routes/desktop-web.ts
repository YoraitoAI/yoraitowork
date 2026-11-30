import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { Readable } from "node:stream";

import { ApiError } from "../errors.js";
import type { ServerConfig, TokenScope } from "../types.js";
import { matchRoute, addRoute, type RequestContext, type Route } from "./registry.js";

// The desktop app's renderer reaches its computer through `desktopBridge`, which the Electron main process answers
// over IPC (packages/types/src/desktop-ipc.ts lists every command). In a browser there is no main process, so the web
// version sends the same calls here: POST /desktop/command/<name> with { args }. Each command the server can answer
// is listed below with the token scope it needs; anything else is answered `not_available` so the page can hide it.
//
// Most entries translate the desktop call's arguments (which name a folder on disk) into the server's own workspace
// routes, so approvals, audit records and reload events stay where they already are.

const READ_ONLY: TokenScope = "viewer";
/** Largest file /desktop/file hands back, so one request cannot stream a disk image. */
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;

interface RegisterDesktopCommandRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  serverVersion: string;
  jsonResponse: (data: unknown, status?: number) => Response;
  readJsonBody: (request: Request) => Promise<unknown>;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  /** The managed policy check the server runs on every request, run again for the route a command is sent on to. */
  assertRequest: (request: Request, path: string) => Promise<void>;
  env?: Record<string, string | undefined>;
}

type ExecResult = { ok: boolean; status: number; stdout: string; stderr: string };

function execResult(ok: boolean, stdout = "", stderr = ""): ExecResult {
  return { ok, status: ok ? 0 : 1, stdout, stderr };
}

type Call = {
  /** Sends a request to one of the server's own client routes, as the same caller, and returns its JSON. */
  forward: (method: string, path: string, body?: unknown) => Promise<unknown>;
  /** The server workspace a desktop call's folder argument names (the first workspace when it names none). */
  workspaceFor: (projectDir: unknown) => { id: string; path: string };
};

type Command = { scope: TokenScope; run: (call: Call, args: unknown[]) => Promise<unknown> };

const text = (value: unknown) => String(value ?? "").trim();
const skillPath = (workspaceId: string, name?: string) =>
  `/workspace/${encodeURIComponent(workspaceId)}/skills${name === undefined ? "" : `/${encodeURIComponent(name)}`}`;

type SkillItem = { name: string; path: string; description?: string; trigger?: string; scope?: string };

/**
 * The skills in the workspace folder itself, as the desktop's listLocalSkills returns them. The server's list also
 * walks up the parent folders (to the git root, or the drive root without one), which would show the server user's
 * own ~/.claude/skills as this workspace's.
 */
async function projectSkills(call: Call, workspace: { id: string; path: string }): Promise<SkillItem[]> {
  const listed = await call.forward("GET", skillPath(workspace.id)) as { items?: SkillItem[] };
  const items = Array.isArray(listed?.items) ? listed.items : [];
  return items.filter((item) => typeof item.path === "string" && inside(resolve(workspace.path), resolve(item.path)));
}

function createCommandTable(options: RegisterDesktopCommandRoutesOptions): Record<string, Command> {
  const env = options.env ?? process.env;
  return {
    appBuildInfo: {
      scope: READ_ONLY,
      run: async () => ({
        version: options.serverVersion,
        gitSha: env.OPENWORK_GIT_SHA ?? null,
        buildEpoch: env.OPENWORK_BUILD_EPOCH ?? null,
        openworkDevMode: env.OPENWORK_DEV_MODE === "1",
      }),
    },
    readOpencodeConfig: {
      scope: READ_ONLY,
      run: async (call, [scope, projectDir]) => {
        const { id } = call.workspaceFor(projectDir);
        const query = new URLSearchParams({ scope: text(scope) || "project" });
        return call.forward("GET", `/workspace/${encodeURIComponent(id)}/opencode-config?${query}`);
      },
    },
    writeOpencodeConfig: {
      scope: "collaborator",
      run: async (call, [scope, projectDir, content]) => {
        const { id } = call.workspaceFor(projectDir);
        const saved = await call.forward("POST", `/workspace/${encodeURIComponent(id)}/opencode-config`, {
          scope: text(scope) || "project",
          content: String(content ?? ""),
        }) as { path?: string };
        return execResult(true, `Saved ${saved?.path ?? "config"}`);
      },
    },
    listLocalSkills: {
      scope: READ_ONLY,
      run: async (call, [projectDir]) => {
        const items = await projectSkills(call, call.workspaceFor(projectDir));
        return items.map((item) => ({
          name: item.name,
          path: item.path,
          ...(item.description ? { description: item.description } : {}),
          ...(item.trigger ? { trigger: item.trigger } : {}),
        }));
      },
    },
    readLocalSkill: {
      scope: READ_ONLY,
      run: async (call, [projectDir, name]) => {
        const workspace = call.workspaceFor(projectDir);
        const skill = text(name);
        if (!(await projectSkills(call, workspace)).some((item) => item.name === skill)) {
          throw new ApiError(404, "skill_not_found", "Skill not found");
        }
        const read = await call.forward("GET", skillPath(workspace.id, skill)) as {
          item?: SkillItem;
          content?: string;
        };
        return { path: read?.item?.path ?? "", content: String(read?.content ?? "") };
      },
    },
    writeLocalSkill: {
      scope: "collaborator",
      run: async (call, [projectDir, name, content]) => {
        const workspace = call.workspaceFor(projectDir);
        const skill = text(name);
        if (!(await projectSkills(call, workspace)).some((item) => item.name === skill)) return execResult(false, "", "Skill not found");
        const body = String(content ?? "");
        await call.forward("POST", skillPath(workspace.id), { name: skill, content: body.endsWith("\n") ? body : `${body}\n` });
        return execResult(true, `Saved skill ${skill}`);
      },
    },
    installSkillTemplate: {
      scope: "collaborator",
      run: async (call, [projectDir, name, content, flags]) => {
        const workspace = call.workspaceFor(projectDir);
        const skill = text(name);
        const overwrite = (flags as { overwrite?: unknown } | undefined)?.overwrite === true;
        const existing = (await projectSkills(call, workspace)).find((item) => item.name === skill);
        if (existing && !overwrite) return execResult(false, "", `Skill already exists at ${existing.path}`);
        const saved = await call.forward("POST", skillPath(workspace.id), { name: skill, content: String(content ?? "") }) as { path?: string };
        return execResult(true, `Installed skill to ${saved?.path ?? skill}`);
      },
    },
    uninstallSkill: {
      scope: "collaborator",
      run: async (call, [projectDir, name]) => {
        const skill = text(name);
        try {
          await call.forward("DELETE", skillPath(call.workspaceFor(projectDir).id, skill));
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) {
            return execResult(false, "", "Skill not found in .opencode/skills or .claude/skills");
          }
          throw error;
        }
        return execResult(true, `Removed skill ${skill}`);
      },
    },
  };
}

function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The folders /desktop/file may read from: the server's workspaces and authorized folders, as real paths. */
async function downloadRoots(config: ServerConfig): Promise<string[]> {
  const roots: string[] = [];
  for (const candidate of [...config.workspaces.map((workspace) => workspace.path), ...(config.authorizedRoots ?? [])]) {
    if (!candidate) continue;
    try {
      roots.push(await realpath(candidate));
    } catch {
      // A configured folder that does not exist offers nothing to download.
    }
  }
  return roots;
}

function attachmentName(path: string): string {
  const name = basename(path) || "download";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function registerDesktopCommandRoutes(options: RegisterDesktopCommandRoutesOptions): void {
  const { routes, config, jsonResponse, readJsonBody, requireClientScope, assertRequest } = options;
  const table = createCommandTable(options);

  const callFor = (ctx: RequestContext): Call => ({
    workspaceFor(projectDir) {
      const dir = text(projectDir);
      const workspace = dir
        ? config.workspaces.find((candidate) => samePath(candidate.path, dir))
        : config.workspaces[0];
      if (!workspace) {
        throw new ApiError(404, "workspace_not_found", dir
          ? "This folder is not one of this server's workspaces."
          : "This server has no workspace yet.");
      }
      return { id: workspace.id, path: workspace.path };
    },
    async forward(method, path, body) {
      const url = new URL(path, ctx.url.origin);
      const matched = matchRoute(routes, method, url.pathname);
      // Only the server's own client routes, never host or unauthenticated ones, and never this route again.
      if (!matched || matched.auth !== "client" || url.pathname.startsWith("/desktop/")) {
        throw new ApiError(500, "desktop_command_misrouted", `No client route for ${method} ${url.pathname}`);
      }
      const headers = new Headers();
      const authorization = ctx.request.headers.get("authorization");
      if (authorization) headers.set("authorization", authorization);
      if (body !== undefined) headers.set("content-type", "application/json");
      const request = new Request(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctx.request.signal,
      });
      await assertRequest(request, url.pathname);
      const response = await matched.handler({ ...ctx, request, url, params: matched.params });
      const raw = await response.text();
      const json = raw ? JSON.parse(raw) as Record<string, unknown> : null;
      if (!response.ok) {
        throw new ApiError(
          response.status,
          typeof json?.code === "string" ? json.code : "request_failed",
          typeof json?.message === "string" ? json.message : `Request failed (${response.status})`,
          json?.details,
        );
      }
      return json;
    },
  });

  addRoute(routes, "POST", "/desktop/command/:name", "client", async (ctx) => {
    const name = ctx.params.name;
    const body = await readJsonBody(ctx.request) as { args?: unknown };
    const args = Array.isArray(body?.args) ? body.args : [];
    // The Flows workbench keeps its own table of commands and scopes (routes/finance.ts).
    if (name.startsWith("finance")) {
      const forwarded = await callFor(ctx).forward("POST", `/finance/command/${encodeURIComponent(name)}`, { args }) as { result?: unknown };
      return jsonResponse({ result: forwarded?.result ?? null });
    }
    const command = Object.hasOwn(table, name) ? table[name] : undefined;
    if (!command) {
      return jsonResponse({
        code: "not_available",
        message: `${name} needs the desktop app; the web version does not offer it.`,
        command: name,
      }, 501);
    }
    requireClientScope(ctx, command.scope);
    return jsonResponse({ result: (await command.run(callFor(ctx), args)) ?? null });
  });

  // "Open" and "Show in folder" have no meaning in a browser on another computer: the file is downloaded instead.
  // Only files inside the server's workspaces and authorized folders, after following links.
  addRoute(routes, "GET", "/desktop/file", "client", async (ctx) => {
    requireClientScope(ctx, READ_ONLY);
    const target = text(ctx.url.searchParams.get("path"));
    if (!target || !isAbsolute(target)) throw new ApiError(400, "invalid_path", "path must be an absolute path");
    let real: string;
    try {
      real = await realpath(target);
    } catch {
      throw new ApiError(404, "file_not_found", "File not found");
    }
    const roots = await downloadRoots(config);
    if (!roots.some((root) => inside(root, real))) {
      throw new ApiError(403, "path_outside_workspace", "Only files inside this server's workspaces can be downloaded.");
    }
    const info = await stat(real);
    if (!info.isFile()) throw new ApiError(400, "not_a_file", "Folders cannot be downloaded; pick a file inside it.");
    if (info.size > MAX_DOWNLOAD_BYTES) throw new ApiError(413, "too_large", "Files over 512 MB cannot be downloaded here.");
    return new Response(Readable.toWeb(createReadStream(real)) as unknown as ReadableStream, {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(info.size),
        "content-disposition": attachmentName(real),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });
}

/** The commands the server answers, for tests and the docs. */
export function desktopWebCommandScopes(): Record<string, TokenScope> {
  const table = createCommandTable({} as RegisterDesktopCommandRoutesOptions);
  return Object.fromEntries(Object.entries(table).map(([name, command]) => [name, command.scope]));
}
