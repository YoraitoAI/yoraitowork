import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

function send(res, status, body, contentType = "application/json") {
  res.writeHead(status, { ...CORS, "Content-Type": contentType });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

/**
 * Deterministic OpenAI-compatible local model for tests and demos.
 * Behavior: ok | model_missing | http_500 | slow | malformed
 */
export function startFakeLocalModel({ port = 0, behavior = "ok" } = {}) {
  const server = createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/health") {
      send(res, 200, { ok: true, behavior });
      return;
    }

    if (url.pathname === "/v1/models") {
      if (behavior === "http_500") return send(res, 500, { error: "fake failure" });
      if (behavior === "model_missing") return send(res, 200, { data: [] });
      return send(res, 200, { data: [{ id: "yoraito-essential-v1" }] });
    }

    if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
      let body = {};
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, { error: "bad json" });
      }

      if (behavior === "http_500") return send(res, 500, { error: "fake failure" });
      if (behavior === "model_missing") return send(res, 404, { error: "model not found" });
      if (behavior === "slow") {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      if (behavior === "malformed") return send(res, 200, { choices: [] });

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const text = messages.map((message) => String(message.content ?? "")).join("\n");
      const content = /mismatch|1,200,000|stale/i.test(text)
        ? "The cached total is 1,200,000.00 but the recalculated total is 1,240,500.00. The workbook was saved before the last two postings. Re-save the workbook or accept the recalculated total."
        : "Local model answer: the receipt is internally consistent and ready for review.";
      return send(res, 200, {
        model: body.model ?? "yoraito-essential-v1",
        choices: [{ message: { role: "assistant", content } }],
      });
    }

    send(res, 404, { error: "not found" });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.FAKE_LOCAL_MODEL_PORT ?? 5301);
  const behavior = process.env.FAKE_LOCAL_MODEL_BEHAVIOR ?? "ok";
  const fake = await startFakeLocalModel({ port, behavior });
  console.log(`fake local model on ${fake.url} (${behavior})`);
}
