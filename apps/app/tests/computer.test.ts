import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computerProgramTool } from "../src/finance/operations/computer";

const saved = process.env.OPENWORK_UI_CONTROL_DISCOVERY;
afterEach(() => { if (saved === undefined) delete process.env.OPENWORK_UI_CONTROL_DISCOVERY; else process.env.OPENWORK_UI_CONTROL_DISCOVERY = saved; });

describe("computer.program", () => {
  test("replays a captured program through the local UI bridge", async () => {
    let body = "";
    const server = createServer(async (request, response) => {
      for await (const chunk of request) body += chunk;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, value: 42 }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const dir = mkdtempSync(join(tmpdir(), "yoraito-computer-"));
    try {
      const port = (server.address() as { port: number }).port;
      writeFileSync(join(dir, "bridge.json"), JSON.stringify({ baseUrl: `http://127.0.0.1:${port}`, token: "token" }));
      process.env.OPENWORK_UI_CONTROL_DISCOVERY = join(dir, "bridge.json");
      const result = await computerProgramTool.run({ sessionId: "ses", surface: "computer", code: "return 42" }) as { ok: boolean };
      expect(result.ok).toBe(true);
      expect(JSON.parse(body)).toMatchObject({ sessionId: "ses", code: "return 42", surface: "computer" });
    } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
