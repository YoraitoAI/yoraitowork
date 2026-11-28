import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { ApiError } from "../errors.js";
import { financeWebAvailable, financeWorkbench } from "../finance-web.js";
import type { ServerConfig, TokenScope } from "../types.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

interface RegisterFinanceRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: (data: unknown, status?: number) => Response;
  readJsonBody: (request: Request) => Promise<unknown>;
  ensureWritable: (config: ServerConfig) => void;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
}

/**
 * The scope each workbench command needs. Reading needs a viewer token, changing flows and running them a
 * collaborator, and anything that touches stored credentials or the actor's roles the owner. A command that is not
 * listed is not offered over HTTP at all.
 */
export const FINANCE_COMMAND_SCOPES: Readonly<Record<string, TokenScope>> = Object.freeze({
  financeFlowList: "viewer",
  financeCapabilityList: "viewer",
  financeSourceList: "viewer",
  financeArtifactRead: "viewer",
  financeArtifactStat: "viewer",
  financeFlowRuns: "viewer",
  financeFlowApprovals: "viewer",
  financeJournalList: "viewer",
  financeClientList: "viewer",
  financeLocalActor: "viewer",
  financeConnectorList: "viewer",
  financeDecisionList: "viewer",
  financeFlowDrafts: "viewer",
  financeFlowEvidence: "viewer",
  financeDataSnapshotList: "viewer",
  financeDataSnapshotInspect: "viewer",
  financeScheduleList: "viewer",
  financeSourceWatchList: "viewer",
  financeSourceSync: "collaborator",
  financeFlowApprove: "collaborator",
  financeJournalPropose: "collaborator",
  financeJournalApprove: "collaborator",
  financeJournalCommit: "collaborator",
  financeClientCreate: "collaborator",
  financeClientSetActive: "collaborator",
  financeFlowResume: "collaborator",
  financeConnectorHealth: "collaborator",
  financeDecisionRecord: "collaborator",
  financeFlowDraft: "collaborator",
  financeFlowLocalDraft: "collaborator",
  financeFlowCapture: "collaborator",
  financeFlowFreeze: "collaborator",
  financeFlowRunStored: "collaborator",
  financeScheduleSave: "collaborator",
  financeScheduleDelete: "collaborator",
  financeScheduleRunDue: "collaborator",
  financeSourceWatchSave: "collaborator",
  financeSourceWatchDelete: "collaborator",
  financeSourceWatchRestart: "collaborator",
  financeBrowserDemo: "collaborator",
  financeFlowRevealArtifact: "viewer",
  financeConnectorSave: "owner",
  financeConnectorDelete: "owner",
  financeActorSaveRoles: "owner",
});

const READ_ONLY_SCOPE: TokenScope = "viewer";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const OAUTH_TTL_MS = 10 * 60_000;

type OAuthAttempt = { status: "pending" | "done" | "failed"; result?: unknown; error?: string; createdAt: number };
const oauthAttempts = new Map<string, OAuthAttempt>();

function forgetOldAttempts(now = Date.now()): void {
  for (const [id, attempt] of oauthAttempts) if (now - attempt.createdAt > OAUTH_TTL_MS) oauthAttempts.delete(id);
}

/** JSON has no bytes: a binary run output travels as base64 and the app turns it back into bytes. */
function toJsonSafe(value: unknown): unknown {
  if (value && typeof value === "object" && "data" in value && (value as { data: unknown }).data instanceof Uint8Array) {
    const record = value as { data: Uint8Array };
    return { ...record, data: Buffer.from(record.data).toString("base64"), encoding: "base64" };
  }
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A file name safe to keep: no folders, no control characters, not empty. */
export function safeUploadName(value: string | null): string {
  const name = basename(String(value ?? "").replace(/\\/g, "/")).replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim().slice(0, 180);
  if (!name || name === "." || name === "..") throw new ApiError(400, "invalid_name", "A file name is required.");
  return name;
}

export function registerFinanceRoutes(options: RegisterFinanceRoutesOptions): void {
  const { routes, config, jsonResponse, readJsonBody, ensureWritable, requireClientScope } = options;

  const workbench = () => {
    if (!financeWebAvailable()) {
      throw new ApiError(404, "finance_unavailable", "The Flows workbench is part of YoraitoWork and needs its finance server.");
    }
    return financeWorkbench(config);
  };

  addRoute(routes, "GET", "/finance/status", "client", async (ctx) => {
    requireClientScope(ctx, READ_ONLY_SCOPE);
    if (!financeWebAvailable()) return jsonResponse({ enabled: false });
    return jsonResponse({ enabled: true, oauthNeedsSameComputer: true });
  });

  addRoute(routes, "POST", "/finance/command/:command", "client", async (ctx) => {
    const command = ctx.params.command;
    const scope = Object.hasOwn(FINANCE_COMMAND_SCOPES, command) ? FINANCE_COMMAND_SCOPES[command] : undefined;
    if (!scope) throw new ApiError(404, "unknown_command", `Unknown finance command: ${command}`);
    requireClientScope(ctx, scope);
    if (scope !== READ_ONLY_SCOPE) ensureWritable(config);
    const body = await readJsonBody(ctx.request) as { args?: unknown };
    const args = Array.isArray(body?.args) ? body.args : [];
    try {
      return jsonResponse({ result: toJsonSafe(await workbench().dispatch(command, args)) ?? null });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, "finance_command_failed", errorMessage(error));
    }
  });

  // A file the person picks in the browser lives on their computer, not the server's. It is uploaded into the active
  // client's folder and the flow is given that path, as the desktop gives it the picked file's path.
  addRoute(routes, "POST", "/finance/upload", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    ensureWritable(config);
    const name = safeUploadName(ctx.url.searchParams.get("name"));
    const declared = Number(ctx.request.headers.get("content-length") ?? "0");
    if (declared > MAX_UPLOAD_BYTES) throw new ApiError(413, "too_large", "Files up to 50 MB can be uploaded.");
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new ApiError(413, "too_large", "Files up to 50 MB can be uploaded.");
    const env = await workbench().clientEnv();
    const folder = join(dirname(env.YORAITO_RUN_DIR), "uploads", randomUUID());
    await mkdir(folder, { recursive: true });
    const path = join(folder, name);
    await writeFile(path, bytes, { mode: 0o600 });
    return jsonResponse({ path, name, size: bytes.byteLength });
  });

  // Connecting a provider by its sign-in page. The page sends the person back to a listener on the server's own
  // loopback address, so this works when the browser runs on the same computer as the server. Otherwise the
  // credentials are entered in the connector form.
  addRoute(routes, "POST", "/finance/oauth/:id", "client", async (ctx) => {
    requireClientScope(ctx, "owner");
    ensureWritable(config);
    forgetOldAttempts();
    const attemptId = randomUUID();
    const attempt: OAuthAttempt = { status: "pending", createdAt: Date.now() };
    oauthAttempts.set(attemptId, attempt);
    let gotUrl: (url: string) => void = () => undefined;
    const signInUrl = new Promise<string>((resolve) => { gotUrl = resolve; });
    const running = workbench().financeConnectorOAuth(ctx.params.id, (url) => { gotUrl(url); });
    running.then(
      (result) => { attempt.status = "done"; attempt.result = result; },
      (error) => { attempt.status = "failed"; attempt.error = errorMessage(error); },
    );
    try {
      const url = await Promise.race([signInUrl, running.then(() => "")]);
      if (!url) throw new Error(attempt.error ?? "The provider returned no sign-in page.");
      return jsonResponse({ attemptId, url });
    } catch (error) {
      oauthAttempts.delete(attemptId);
      throw new ApiError(400, "oauth_failed", errorMessage(error));
    }
  });

  addRoute(routes, "GET", "/finance/oauth/:attemptId", "client", async (ctx) => {
    requireClientScope(ctx, "owner");
    const attempt = oauthAttempts.get(ctx.params.attemptId);
    if (!attempt) throw new ApiError(404, "unknown_attempt", "This sign-in has finished or expired.");
    if (attempt.status !== "pending") oauthAttempts.delete(ctx.params.attemptId);
    return jsonResponse({ status: attempt.status, result: attempt.result ?? null, error: attempt.error ?? null });
  });
}
