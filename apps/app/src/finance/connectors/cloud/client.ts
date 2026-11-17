import { sha256 } from "../../hash";

export type CloudProvider = "google" | "microsoft";

export type CloudConnection = {
  provider: CloudProvider;
  /** Shared mailbox / delegated user; defaults to /me. */
  mailbox?: string;
  timeoutMs?: number;
};

export type CloudFailure = "auth" | "forbidden" | "not_found" | "rate_limited" | "bad_response" | "unreachable" | "server_error" | "unsupported" | "conflict";

export class CloudError extends Error {
  constructor(readonly code: CloudFailure, message: string, readonly status: number | null = null) {
    super(message);
    this.name = "CloudError";
  }
}

type FetchLike = typeof fetch;

type Token = { accessToken: string; expiresAt: number };

type CloudConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tenantId?: string;
  tokenUrl: string;
  apiBase: string;
  scope?: string;
};

function env(provider: CloudProvider, suffix: string): string | undefined {
  return process.env[`YORAITO_${provider.toUpperCase()}_${suffix}`]?.trim() || undefined;
}

export function cloudConfigFromEnv(connection: CloudConnection, environment = process.env): CloudConfig {
  const provider = connection.provider;
  const prefix = `YORAITO_${provider.toUpperCase()}`;
  const clientId = environment[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = environment[`${prefix}_CLIENT_SECRET`]?.trim();
  const refreshToken = environment[`${prefix}_REFRESH_TOKEN`]?.trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new CloudError("auth", `${provider} is not configured. Set ${prefix}_CLIENT_ID, ${prefix}_CLIENT_SECRET, and ${prefix}_REFRESH_TOKEN.`);
  }
  if (provider === "google") {
    return {
      clientId,
      clientSecret,
      refreshToken,
      tokenUrl: environment.YORAITO_GOOGLE_TOKEN_URL?.trim() || "https://oauth2.googleapis.com/token",
      apiBase: environment.YORAITO_GOOGLE_API_BASE?.trim() || "https://www.googleapis.com",
      scope: environment.YORAITO_GOOGLE_SCOPE?.trim() || "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly",
    };
  }
  const tenantId = environment.YORAITO_MICROSOFT_TENANT_ID?.trim() || "common";
  return {
    clientId,
    clientSecret,
    refreshToken,
    tenantId,
    tokenUrl: environment.YORAITO_MICROSOFT_TOKEN_URL?.trim() || `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    apiBase: environment.YORAITO_MICROSOFT_API_BASE?.trim() || "https://graph.microsoft.com",
    scope: environment.YORAITO_MICROSOFT_SCOPE?.trim() || "offline_access Mail.Read Files.Read",
  };
}

function failureForStatus(status: number): CloudFailure {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_response";
}

export type CloudEmail = {
  id: string;
  threadId?: string;
  subject?: string;
  from?: string;
  to?: string;
  date?: string;
  snippet?: string;
  webLink?: string;
  attachments?: Array<{ id: string; name: string; mimeType?: string; size?: number }>;
  bodyText?: string;
};

export type CloudDriveFile = {
  id: string;
  name: string;
  mimeType?: string;
  size?: number;
  modifiedTime?: string;
  webUrl?: string;
  md5?: string;
  contentBase64?: string;
  contentHash?: string;
};

export type CloudDriveChange = {
  id: string;
  name: string;
  deleted: boolean;
  isFolder: boolean;
  mimeType?: string;
  size?: number;
  modifiedTime?: string;
  webUrl?: string;
  md5?: string;
};

export type CloudClient = {
  searchEmail(query: string, limit?: number): Promise<CloudEmail[]>;
  readEmail(id: string): Promise<CloudEmail>;
  downloadAttachment(messageId: string, attachmentId: string): Promise<{ name: string; mimeType?: string; size: number; base64: string; sha256: string }>;
  searchDrive(query: string, limit?: number): Promise<CloudDriveFile[]>;
  readDriveFile(id: string): Promise<CloudDriveFile>;
  syncDriveChanges(input?: { folderId?: string; cursor?: string; limit?: number }): Promise<{ cursor?: string; changes: CloudDriveChange[] }>;
  /** Save a new file to OneDrive (Microsoft only). Never overwrites; reads the file back and checks it matches. */
  uploadDriveFile(input: { folder: string; name: string; bytes: Uint8Array }): Promise<CloudUploadReceipt>;
};

export type CloudUploadReceipt = {
  id: string;
  name: string;
  folder: string;
  webUrl?: string;
  size: number;
  contentHash: string;
};

/** Largest file sent in one request. Microsoft's simple upload is meant for small files; bigger ones need an upload session, which is not built. */
export const SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

const ONEDRIVE_BAD_CHARS = /["*:<>?/\\|\u0000-\u001f]/;

/** Check one folder segment or file name for OneDrive and name the exact problem. Nothing is cleaned up for the caller. */
function checkOneDriveName(value: string, what: string): void {
  if (value.trim() === "") throw new CloudError("bad_response", `The ${what} is empty.`);
  if (value === "." || value === "..") throw new CloudError("bad_response", `The ${what} "${value}" is not allowed.`);
  if (value !== value.trim() || value.endsWith(".")) throw new CloudError("bad_response", `The ${what} "${value}" cannot start or end with a space, or end with a dot.`);
  const bad = value.match(ONEDRIVE_BAD_CHARS);
  if (bad) throw new CloudError("bad_response", `The ${what} "${value}" contains "${bad[0]}", which OneDrive does not allow.`);
  if (value.length > 255) throw new CloudError("bad_response", `The ${what} is longer than 255 characters.`);
}

/** "Close/2026-02" + "pack.xlsx" -> the encoded Graph path, after checking every part. */
export function oneDriveItemPath(folder: string, name: string): { folder: string; path: string } {
  if (folder.trim() === "") throw new CloudError("bad_response", "The folder is empty. Name a folder; the OneDrive root is not used.");
  const segments = folder.split("/");
  for (const segment of segments) checkOneDriveName(segment, "folder name");
  checkOneDriveName(name, "file name");
  return { folder: segments.join("/"), path: [...segments, name].map(encodeURIComponent).join("/") };
}

function base64UrlToBase64(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
}

function bytesToBase64(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(base64UrlToBase64(value)), (character) => character.charCodeAt(0));
}

export function createCloudClient(connection: CloudConnection, fetchImpl: FetchLike = fetch): CloudClient {
  const config = cloudConfigFromEnv(connection);
  const timeoutMs = connection.timeoutMs ?? 20_000;
  let token: Token | null = null;

  const fetchWithTimeout = async (url: string, init: RequestInit): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw new CloudError("unreachable", "The cloud provider did not respond before the timeout.");
      throw new CloudError("unreachable", "Could not reach the cloud provider.");
    } finally {
      clearTimeout(timer);
    }
  };

  const refresh = async (): Promise<string> => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.accessToken;
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: "refresh_token",
      ...(config.scope ? { scope: config.scope } : {}),
    });
    const response = await fetchWithTimeout(config.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
    });
    if (!response.ok) throw new CloudError(failureForStatus(response.status), `Token refresh failed with HTTP ${response.status}.`, response.status);
    const parsed = await response.json() as { access_token?: string; expires_in?: number };
    if (!parsed.access_token) throw new CloudError("bad_response", "Token response had no access token.");
    token = { accessToken: parsed.access_token, expiresAt: Date.now() + (parsed.expires_in ?? 3600) * 1000 };
    return token.accessToken;
  };

  const request = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const accessToken = await refresh();
    const response = await fetchWithTimeout(url, {
      ...init,
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...(init.headers ?? {}) },
    });
    if (!response.ok) throw new CloudError(failureForStatus(response.status), `Cloud provider returned HTTP ${response.status}.`, response.status);
    return response;
  };

  const json = async (url: string, init?: RequestInit): Promise<unknown> => {
    try {
      return await (await request(url, init)).json();
    } catch (error) {
      if (error instanceof CloudError) throw error;
      throw new CloudError("bad_response", "Cloud provider returned malformed JSON.");
    }
  };

  if (connection.provider === "google") {
    const gmail = (path: string) => `${config.apiBase}${path}`;
    const drive = (path: string) => `${config.apiBase}${path}`;
    const messageSummary = async (id: string): Promise<CloudEmail> => {
      const value = await json(gmail(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`)) as {
        id: string; threadId?: string; snippet?: string;
        payload?: { headers?: Array<{ name: string; value: string }> };
      };
      const headers = new Map((value.payload?.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]));
      return {
        id: value.id,
        threadId: value.threadId,
        subject: headers.get("subject"),
        from: headers.get("from"),
        to: headers.get("to"),
        date: headers.get("date"),
        snippet: value.snippet,
      };
    };
    return {
      async searchEmail(query, limit = 10) {
        const listing = await json(gmail(`/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${Math.min(Math.max(limit, 1), 25)}`)) as { messages?: Array<{ id: string }> };
        return Promise.all((listing.messages ?? []).slice(0, limit).map((message) => messageSummary(message.id)));
      },
      async readEmail(id) {
        const value = await json(gmail(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`)) as {
          id: string; threadId?: string; snippet?: string;
          payload?: { headers?: Array<{ name: string; value: string }>; parts?: Array<Record<string, unknown>> };
        };
        const summary = await messageSummary(id);
        const parts = (value.payload?.parts ?? []) as Array<{ mimeType?: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number } }>;
        const body = value.payload as unknown as { body?: { data?: string }; parts?: typeof parts };
        const textPart = parts.find((part) => part.mimeType === "text/plain" && part.body?.data);
        const bodyData = textPart?.body?.data ?? body.body?.data;
        const attachments = parts.filter((part) => part.body && "attachmentId" in part.body).map((part) => ({
          id: String(part.body?.attachmentId ?? ""),
          name: part.filename ?? "attachment",
          mimeType: part.mimeType,
          size: part.body?.size,
        }));
        return { ...summary, ...(bodyData ? { bodyText: new TextDecoder().decode(base64ToBytes(bodyData)) } : {}), attachments };
      },
      async downloadAttachment(messageId, attachmentId) {
        const value = await json(gmail(`/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`)) as { data?: string; size?: number };
        if (!value.data) throw new CloudError("bad_response", "Gmail returned no attachment data.");
        const base64 = base64UrlToBase64(value.data);
        const bytes = base64ToBytes(value.data);
        return { name: attachmentId, size: value.size ?? bytes.byteLength, base64, sha256: await sha256(bytesToBase64(bytes)) };
      },
      async syncDriveChanges(input = {}) {
        let cursor = input.cursor?.trim();
        if (!cursor) {
          const start = await json(drive("/drive/v3/changes/startPageToken")) as { startPageToken?: string };
          cursor = start.startPageToken;
          if (!cursor) throw new CloudError("bad_response", "Google Drive returned no start page token.");
        }
        const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
        const changes: CloudDriveChange[] = [];
        let next = cursor;
        for (let page = 0; page < 10; page += 1) {
          const value = await json(drive(`/drive/v3/changes?pageToken=${encodeURIComponent(next)}&pageSize=${limit}&fields=nextPageToken,newStartPageToken,changes(removed,fileId,file(id,name,mimeType,size,modifiedTime,webViewLink,md5Checksum))`)) as {
            nextPageToken?: string; newStartPageToken?: string;
            changes?: Array<{ removed?: boolean; fileId?: string; file?: Record<string, unknown> }>;
          };
          for (const change of value.changes ?? []) {
            const file = change.file ?? {};
            changes.push({
              id: String(file.id ?? change.fileId ?? ""),
              name: String(file.name ?? file.id ?? change.fileId ?? "Untitled"),
              deleted: Boolean(change.removed),
              isFolder: file.mimeType === "application/vnd.google-apps.folder",
              mimeType: file.mimeType as string | undefined,
              size: file.size ? Number(file.size) : undefined,
              modifiedTime: file.modifiedTime as string | undefined,
              webUrl: file.webViewLink as string | undefined,
              md5: file.md5Checksum as string | undefined,
            });
          }
          if (value.newStartPageToken) return { cursor: value.newStartPageToken, changes };
          if (!value.nextPageToken) return { cursor: value.nextPageToken, changes };
          next = value.nextPageToken;
        }
        return { cursor: next, changes };
      },
      async uploadDriveFile() {
        throw new CloudError("unsupported", "Uploading is supported for OneDrive (Microsoft) only.");
      },
      async searchDrive(query, limit = 10) {
        const value = await json(drive(`/drive/v3/files?q=${encodeURIComponent(`name contains '${query.replace(/'/g, "\\'")}'`)}&pageSize=${Math.min(Math.max(limit, 1), 50)}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,md5Checksum)`)) as { files?: Array<Record<string, unknown>> };
        return (value.files ?? []).map((file) => ({
          id: String(file.id), name: String(file.name), mimeType: file.mimeType as string | undefined,
          size: file.size ? Number(file.size) : undefined, modifiedTime: file.modifiedTime as string | undefined,
          webUrl: file.webViewLink as string | undefined, md5: file.md5Checksum as string | undefined,
        }));
      },
      async readDriveFile(id) {
        const metadata = await json(drive(`/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,modifiedTime,webViewLink,md5Checksum`)) as Record<string, unknown>;
        const response = await request(drive(`/drive/v3/files/${encodeURIComponent(id)}?alt=media`), { headers: { Accept: "*/*" } });
        const bytes = new Uint8Array(await response.arrayBuffer());
        const base64 = bytesToBase64(bytes);
        return {
          id: String(metadata.id), name: String(metadata.name), mimeType: metadata.mimeType as string | undefined,
          size: bytes.byteLength, modifiedTime: metadata.modifiedTime as string | undefined,
          webUrl: metadata.webViewLink as string | undefined, md5: metadata.md5Checksum as string | undefined,
          contentBase64: base64, contentHash: await sha256(base64),
        };
      },
    };
  }

  const graphBase = (path: string) => `${config.apiBase}/v1.0${path}`;
  const mailboxPath = connection.mailbox ? `/users/${encodeURIComponent(connection.mailbox)}` : "/me";
  const drivePath = connection.mailbox ? `/users/${encodeURIComponent(connection.mailbox)}/drive` : "/me/drive";

  const graphEmail = (value: Record<string, unknown>): CloudEmail => ({
    id: String(value.id), threadId: value.conversationId as string | undefined,
    subject: value.subject as string | undefined,
    from: (value.from as { emailAddress?: { address?: string } } | undefined)?.emailAddress?.address,
    to: Array.isArray(value.toRecipients) ? (value.toRecipients as Array<{ emailAddress?: { address?: string } }>).map((entry) => entry.emailAddress?.address).filter(Boolean).join(", ") : undefined,
    date: value.receivedDateTime as string | undefined,
    snippet: value.bodyPreview as string | undefined,
    webLink: value.webLink as string | undefined,
  });

  return {
    async searchEmail(query, limit = 10) {
      const top = Math.min(Math.max(limit, 1), 25);
      const value = await json(graphBase(`${mailboxPath}/messages?$search=${encodeURIComponent(`"${query.replace(/"/g, '\\"')}"`)}&$top=${top}&$select=id,conversationId,subject,from,toRecipients,receivedDateTime,bodyPreview,webLink`)) as { value?: Array<Record<string, unknown>> };
      return (value.value ?? []).map(graphEmail);
    },
    async readEmail(id) {
      const value = await json(graphBase(`${mailboxPath}/messages/${encodeURIComponent(id)}?$select=id,conversationId,subject,from,toRecipients,receivedDateTime,bodyPreview,webLink,body,hasAttachments`), {
        headers: { Prefer: 'outlook.body-content-type="text"' },
      }) as Record<string, unknown>;
      const attachments = value.hasAttachments
        ? await json(graphBase(`${mailboxPath}/messages/${encodeURIComponent(id)}/attachments?$select=id,name,contentType,size`)) as { value?: Array<Record<string, unknown>> }
        : { value: [] };
      return {
        ...graphEmail(value),
        bodyText: (value.body as { content?: string } | undefined)?.content,
        attachments: (attachments.value ?? []).map((entry) => ({
          id: String(entry.id), name: String(entry.name), mimeType: entry.contentType as string | undefined, size: entry.size ? Number(entry.size) : undefined,
        })),
      };
    },
    async downloadAttachment(messageId, attachmentId) {
      const metadata = await json(graphBase(`${mailboxPath}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}?$select=id,name,contentType,size`)) as Record<string, unknown>;
      const response = await request(graphBase(`${mailboxPath}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`), { headers: { Accept: "*/*" } });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const base64 = bytesToBase64(bytes);
      return { name: String(metadata.name ?? "attachment"), mimeType: metadata.contentType as string | undefined, size: bytes.byteLength, base64, sha256: await sha256(base64) };
    },
    async searchDrive(query, limit = 10) {
      const top = Math.min(Math.max(limit, 1), 50);
      const value = await json(graphBase(`${drivePath}/root/search(q='${encodeURIComponent(query.replace(/'/g, "''"))}')?$top=${top}&$select=id,name,file,folder,size,lastModifiedDateTime,webUrl,fileSystemInfo`)) as { value?: Array<Record<string, unknown>> };
      return (value.value ?? []).filter((entry) => entry.file).map((entry) => ({
        id: String(entry.id), name: String(entry.name), mimeType: (entry.file as { mimeType?: string } | undefined)?.mimeType,
        size: entry.size ? Number(entry.size) : undefined, modifiedTime: entry.lastModifiedDateTime as string | undefined, webUrl: entry.webUrl as string | undefined,
      }));
    },
    async syncDriveChanges(input = {}) {
      const root = input.folderId
        ? `${drivePath}/items/${encodeURIComponent(input.folderId)}/delta`
        : `${drivePath}/root/delta`;
      let next = input.cursor?.trim() || graphBase(root);
      const changes: CloudDriveChange[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const value = await json(next) as { value?: Array<Record<string, unknown>>; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
        for (const entry of value.value ?? []) {
          const file = entry.file as { mimeType?: string } | undefined;
          const deleted = Boolean(entry.deleted);
          changes.push({
            id: String(entry.id ?? ""),
            name: String(entry.name ?? entry.id ?? "Untitled"),
            deleted,
            isFolder: Boolean(entry.folder),
            mimeType: file?.mimeType,
            size: entry.size ? Number(entry.size) : undefined,
            modifiedTime: entry.lastModifiedDateTime as string | undefined,
            webUrl: entry.webUrl as string | undefined,
            md5: (entry.file as { hashes?: { quickXorHash?: string; sha1Hash?: string } } | undefined)?.hashes?.quickXorHash,
          });
        }
        cursor = value["@odata.deltaLink"] ?? value["@odata.nextLink"] ?? cursor;
        if (!value["@odata.nextLink"]) break;
        next = value["@odata.nextLink"];
      }
      return { cursor, changes };
    },
    async uploadDriveFile(input) {
      if (input.bytes.byteLength === 0) throw new CloudError("bad_response", "The file is empty.");
      if (input.bytes.byteLength > SIMPLE_UPLOAD_MAX_BYTES) {
        throw new CloudError("bad_response", `The file is ${input.bytes.byteLength} bytes; the largest this connector uploads is ${SIMPLE_UPLOAD_MAX_BYTES}.`);
      }
      const target = oneDriveItemPath(input.folder, input.name);
      let created: Record<string, unknown>;
      try {
        created = await json(graphBase(`${drivePath}/root:/${target.path}:/content?@microsoft.graph.conflictBehavior=fail`), {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: input.bytes as unknown as BodyInit,
        }) as Record<string, unknown>;
      } catch (error) {
        if (error instanceof CloudError && error.status === 409) {
          throw new CloudError("conflict", `"${input.name}" already exists in "${target.folder}" on OneDrive. Nothing was overwritten; use a different name.`, 409);
        }
        if (error instanceof CloudError && error.code === "forbidden") {
          throw new CloudError("forbidden", "OneDrive refused the upload. The Microsoft connection needs the Files.ReadWrite scope (set YORAITO_MICROSOFT_SCOPE and reconnect).", 403);
        }
        throw error;
      }
      if (!created.id) throw new CloudError("bad_response", "OneDrive returned no id for the uploaded file.");
      const back = await this.readDriveFile(String(created.id));
      const sent = await sha256(bytesToBase64(input.bytes));
      if (back.contentHash !== sent) {
        throw new CloudError("bad_response", `OneDrive saved "${input.name}" (id ${String(created.id)}) but reading it back gave different content (sent ${sent}, read back ${back.contentHash}). Check the file in OneDrive.`);
      }
      return { id: String(created.id), name: String(created.name ?? input.name), folder: target.folder, webUrl: (created.webUrl as string | undefined) ?? back.webUrl, size: back.size ?? input.bytes.byteLength, contentHash: sent };
    },
    async readDriveFile(id) {
      const metadata = await json(graphBase(`${drivePath}/items/${encodeURIComponent(id)}?$select=id,name,file,size,lastModifiedDateTime,webUrl,fileSystemInfo`)) as Record<string, unknown>;
      const response = await request(graphBase(`${drivePath}/items/${encodeURIComponent(id)}/content`), { headers: { Accept: "*/*" } });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const base64 = bytesToBase64(bytes);
      return {
        id: String(metadata.id), name: String(metadata.name), mimeType: (metadata.file as { mimeType?: string } | undefined)?.mimeType,
        size: bytes.byteLength, modifiedTime: metadata.lastModifiedDateTime as string | undefined, webUrl: metadata.webUrl as string | undefined,
        contentBase64: base64, contentHash: await sha256(base64),
      };
    },
  };
}
