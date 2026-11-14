import { z } from "zod";

import { createCloudClient } from "../connectors/cloud/client";
import { defineFinanceTool } from "./registry";

const connectionSchema = z.object({
  provider: z.enum(["google", "microsoft"]),
  mailbox: z.string().optional(),
  timeoutMs: z.number().int().positive().max(60_000).optional(),
});

const emailSchema = z.object({
  id: z.string(),
  threadId: z.string().optional(),
  subject: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  date: z.string().optional(),
  snippet: z.string().optional(),
  webLink: z.string().optional(),
  bodyText: z.string().optional(),
  attachments: z.array(z.object({
    id: z.string(),
    name: z.string(),
    mimeType: z.string().optional(),
    size: z.number().optional(),
  })).optional(),
});

const driveSchema = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string().optional(),
  size: z.number().optional(),
  modifiedTime: z.string().optional(),
  webUrl: z.string().optional(),
  md5: z.string().optional(),
  contentBase64: z.string().optional(),
  contentHash: z.string().optional(),
});

const emailSearch = defineFinanceTool({
  name: "finance.email.search",
  title: "Search email",
  description: "Search Gmail or Outlook as the connected member via the provider API. Read-only. Credentials stay in the environment.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ connection: connectionSchema, query: z.string().min(1), limit: z.number().int().min(1).max(25).optional() }),
  outputSchema: z.array(emailSchema),
  async run(input) {
    return createCloudClient(input.connection).searchEmail(input.query, input.limit);
  },
});

const emailRead = defineFinanceTool({
  name: "finance.email.read",
  title: "Read email",
  description: "Read one Gmail or Outlook message, including attachment metadata. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ connection: connectionSchema, id: z.string().min(1) }),
  outputSchema: emailSchema,
  async run(input) {
    return createCloudClient(input.connection).readEmail(input.id);
  },
});

const emailAttachment = defineFinanceTool({
  name: "finance.email.attachment",
  title: "Download email attachment",
  description: "Download one Gmail or Outlook attachment as base64 with a SHA-256 hash. Read-only; saving to the workspace is a separate step.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ connection: connectionSchema, messageId: z.string().min(1), attachmentId: z.string().min(1) }),
  outputSchema: z.object({ name: z.string(), mimeType: z.string().optional(), size: z.number(), base64: z.string(), sha256: z.string() }),
  async run(input) {
    return createCloudClient(input.connection).downloadAttachment(input.messageId, input.attachmentId);
  },
});

const driveSearch = defineFinanceTool({
  name: "finance.drive.search",
  title: "Search cloud drive",
  description: "Search Google Drive or OneDrive/SharePoint files. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ connection: connectionSchema, query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }),
  outputSchema: z.array(driveSchema),
  async run(input) {
    return createCloudClient(input.connection).searchDrive(input.query, input.limit);
  },
});

const driveRead = defineFinanceTool({
  name: "finance.drive.read",
  title: "Read cloud drive file",
  description: "Download a Google Drive or OneDrive/SharePoint file as base64 with a SHA-256 hash. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ connection: connectionSchema, id: z.string().min(1) }),
  outputSchema: driveSchema,
  async run(input) {
    return createCloudClient(input.connection).readDriveFile(input.id);
  },
});

const driveUpload = defineFinanceTool({
  name: "finance.drive.upload",
  title: "Archive a file to OneDrive",
  description:
    "Save a local file (for example a finished close pack) as a new file in a named OneDrive folder, creating the folder if needed. Microsoft connections only. Never overwrites: a name that already exists is an error. Reads the file back and checks its hash matches before returning a receipt. Files over 4 MB are refused. This is a write; add an approval to the flow step if a person should confirm first.",
  category: "artifact",
  sideEffect: "write",
  inputSchema: z.object({
    connection: connectionSchema,
    path: z.string().min(1),
    folder: z.string().min(1),
    /** Defaults to the local file's name. */
    name: z.string().min(1).optional(),
  }),
  outputSchema: z.object({
    id: z.string(),
    name: z.string(),
    folder: z.string(),
    webUrl: z.string().optional(),
    size: z.number().int(),
    contentHash: z.string(),
  }),
  async run(input) {
    const { readFile } = await import("node:fs/promises");
    const { basename } = await import("node:path");
    const bytes = new Uint8Array(await readFile(input.path));
    return createCloudClient(input.connection).uploadDriveFile({ folder: input.folder, name: input.name ?? basename(input.path), bytes });
  },
});

export const cloudTools = [emailSearch, emailRead, emailAttachment, driveSearch, driveRead, driveUpload];
