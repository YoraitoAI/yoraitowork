import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

async function bridge() {
  const { readFile } = await import("node:fs/promises");
  const file = process.env.OPENWORK_UI_CONTROL_DISCOVERY?.trim();
  if (!file) throw new Error("The OpenWork computer bridge is not available.");
  const parsed = JSON.parse(await readFile(file, "utf8")) as { baseUrl?: string; token?: string };
  if (!parsed.baseUrl || !parsed.token) throw new Error("The OpenWork computer bridge is not ready.");
  return { baseUrl: parsed.baseUrl, token: parsed.token };
}

export const computerProgramTool = defineFinanceTool({
  name: "computer.program",
  title: "Replay a captured computer program",
  description: "Run a captured OpenWork computer/browser program through the desktop bridge. Requires an explicit computer session input and flow approval because the program can change state.",
  category: "artifact",
  sideEffect: "write",
  inputSchema: z.object({
    sessionId: z.string().min(1),
    surface: z.enum(["computer", "browser"]).optional(),
    code: z.string().min(1).max(32_000),
    input: z.unknown().optional(),
    timeoutMs: z.number().int().positive().max(120_000).optional(),
  }),
  outputSchema: z.object({ ok: z.boolean().optional(), output: z.unknown() }),
  async run(input) {
    const { baseUrl, token } = await bridge();
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/computer/program`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout((input.timeoutMs ?? 30_000) + 5_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: input.sessionId, surface: input.surface ?? "computer", code: input.code, input: input.input, timeoutMs: input.timeoutMs }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Computer program failed with HTTP ${response.status}: ${text.slice(0, 500)}`);
    const output = JSON.parse(text) as { ok?: boolean };
    return { ...output, output };
  },
});

export const computerOperations: FinanceTool[] = [computerProgramTool];
