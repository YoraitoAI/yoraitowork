import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

function send(res, status, body, contentType = "application/json") {
  res.writeHead(status, { "Content-Type": contentType });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

export function startFakeCloud({ port = 0 } = {}) {
  const state = { tokenRequests: 0, googleCalls: 0, microsoftCalls: 0, lastAuth: "", uploadRequests: 0, lastUploadConflict: "", denyUpload: false, corruptUpload: false, uploads: new Map() };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/token") {
      state.tokenRequests += 1;
      return send(res, 200, { access_token: "cloud-token", expires_in: 3600 });
    }
    state.lastAuth = String(req.headers.authorization ?? "");
    if (url.pathname.startsWith("/google/")) {
      state.googleCalls += 1;
      if (url.pathname.endsWith("/gmail/v1/users/me/messages")) return send(res, 200, { messages: [{ id: "m1" }] });
      if (url.pathname.endsWith("/gmail/v1/users/me/messages/m1")) {
        const full = url.searchParams.get("format") === "full";
        return send(res, 200, {
          id: "m1", threadId: "t1", snippet: "Invoice attached",
          payload: {
            headers: [
              { name: "Subject", value: "Invoice 1042" },
              { name: "From", value: "vendor@example.com" },
              { name: "To", value: "ap@example.com" },
              { name: "Date", value: "2026-09-30" },
            ],
            ...(full ? {
              parts: [
                { mimeType: "text/plain", body: { data: "SGVsbG8gZnJvbSBHbWFpbA==" } },
                { mimeType: "application/pdf", filename: "invoice.pdf", body: { attachmentId: "a1", size: 5 } },
              ],
            } : {}),
          },
        });
      }
      if (url.pathname.endsWith("/gmail/v1/users/me/messages/m1/attachments/a1")) return send(res, 200, { data: "aGVsbG8", size: 5 });
      if (url.pathname.endsWith("/drive/v3/files")) {
        return send(res, 200, { files: [{ id: "f1", name: "ledger.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: "11", modifiedTime: "2026-09-30T00:00:00Z", webViewLink: "https://drive.example/f1", md5Checksum: "abc" }] });
      }
      if (url.pathname.endsWith("/drive/v3/files/f1")) {
        if (url.searchParams.get("alt") === "media") return send(res, 200, "hello drive", "application/octet-stream");
        return send(res, 200, { id: "f1", name: "ledger.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: "11", modifiedTime: "2026-09-30T00:00:00Z", webViewLink: "https://drive.example/f1", md5Checksum: "abc" });
      }
    }
    if (url.pathname.startsWith("/graph/v1.0/")) {
      state.microsoftCalls += 1;
      if (url.pathname.endsWith("/me/messages")) {
        return send(res, 200, { value: [{ id: "m1", conversationId: "c1", subject: "Invoice 1042", from: { emailAddress: { address: "vendor@example.com" } }, toRecipients: [{ emailAddress: { address: "ap@example.com" } }], receivedDateTime: "2026-09-30T00:00:00Z", bodyPreview: "Invoice attached", webLink: "https://outlook.example/m1" }] });
      }
      if (url.pathname.endsWith("/me/messages/m1")) {
        return send(res, 200, { id: "m1", conversationId: "c1", subject: "Invoice 1042", from: { emailAddress: { address: "vendor@example.com" } }, toRecipients: [{ emailAddress: { address: "ap@example.com" } }], receivedDateTime: "2026-09-30T00:00:00Z", bodyPreview: "Invoice attached", webLink: "https://outlook.example/m1", body: { content: "Hello from Outlook" }, hasAttachments: true });
      }
      if (url.pathname.endsWith("/me/messages/m1/attachments")) return send(res, 200, { value: [{ id: "a1", name: "invoice.pdf", contentType: "application/pdf", size: 5 }] });
      if (url.pathname.endsWith("/me/messages/m1/attachments/a1/$value")) return send(res, 200, "hello", "application/octet-stream");
      const uploadMatch = req.method === "PUT" ? decodeURIComponent(url.pathname).match(/\/me\/drive\/root:\/(.+):\/content$/) : null;
      if (uploadMatch) {
        state.uploadRequests += 1;
        state.lastUploadConflict = url.searchParams.get("@microsoft.graph.conflictBehavior");
        if (state.denyUpload) return send(res, 403, { error: "accessDenied" });
        const path = uploadMatch[1];
        if (state.uploads.has(path)) return send(res, 409, { error: "nameAlreadyExists" });
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
          const id = `up-${state.uploads.size + 1}`;
          // `corruptUpload` simulates a provider that stores different bytes than it was sent.
          const stored = state.corruptUpload ? Buffer.from("not what was sent") : Buffer.concat(chunks);
          state.uploads.set(path, { id, bytes: stored, sent: Buffer.concat(chunks) });
          send(res, 201, { id, name: path.split("/").pop(), size: stored.length, webUrl: `https://onedrive.example/${id}` });
        });
        return;
      }
      const uploaded = [...state.uploads.values()].find((entry) => url.pathname.endsWith(`/me/drive/items/${entry.id}`) || url.pathname.endsWith(`/me/drive/items/${entry.id}/content`));
      if (uploaded) {
        if (url.pathname.endsWith("/content")) {
          res.writeHead(200, { "Content-Type": "application/octet-stream" });
          return res.end(uploaded.bytes);
        }
        return send(res, 200, { id: uploaded.id, name: "uploaded", file: { mimeType: "application/octet-stream" }, size: uploaded.bytes.length, webUrl: `https://onedrive.example/${uploaded.id}` });
      }
      if (url.pathname.endsWith("/me/drive/root/search(q='ledger')")) {
        return send(res, 200, { value: [{ id: "f1", name: "ledger.xlsx", file: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, size: 11, lastModifiedDateTime: "2026-09-30T00:00:00Z", webUrl: "https://onedrive.example/f1" }] });
      }
      if (url.pathname.endsWith("/me/drive/items/f1")) {
        return send(res, 200, { id: "f1", name: "ledger.xlsx", file: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, size: 11, lastModifiedDateTime: "2026-09-30T00:00:00Z", webUrl: "https://onedrive.example/f1" });
      }
      if (url.pathname.endsWith("/me/drive/items/f1/content")) return send(res, 200, "hello drive", "application/octet-stream");
    }
    send(res, 404, { error: "not found" });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fake = await startFakeCloud({ port: Number(process.env.FAKE_CLOUD_PORT ?? 5306) });
  console.log(`fake cloud on ${fake.url}`);
}
