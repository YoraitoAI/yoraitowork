import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

/** Pick the system shell. Windows has no bash, so it uses cmd.exe. */
export function shellInvocation(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): { file: string; args: string[]; verbatim: boolean } {
  if (platform === "win32") {
    // cmd.exe needs the whole command wrapped in quotes and passed verbatim,
    // otherwise Node escapes inner quotes in a way cmd does not understand.
    return { file: env.ComSpec ?? env.COMSPEC ?? "cmd.exe", args: ["/d", "/s", "/c", `"${command}"`], verbatim: true };
  }
  return { file: "bash", args: ["-lc", command], verbatim: false };
}

export const shellRunTool = defineFinanceTool({
  name: "shell.run",
  title: "Run a bounded shell command",
  description: "Run one captured shell command with a timeout and explicit working directory. This is a write step and requires flow approval before execution.",
  category: "artifact",
  sideEffect: "write",
  inputSchema: z.object({
    command: z.string().min(1).max(32_000),
    cwd: z.string().min(1).optional(),
    timeoutMs: z.number().int().positive().max(120_000).optional(),
  }),
  outputSchema: z.object({
    stdout: z.string(),
    stderr: z.string(),
    code: z.number().int(),
    commandHash: z.string(),
  }),
  async run(input) {
    const { spawn } = await import("node:child_process");
    const { createHash } = await import("node:crypto");
    const invocation = shellInvocation(input.command);
    const child = spawn(invocation.file, invocation.args, {
      cwd: input.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: invocation.verbatim,
    });
    let stdout = "", stderr = "";
    child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    const timeout = input.timeoutMs ?? 30_000;
    const result = await new Promise<{ code: number; timedOut: boolean }>((resolve) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve({ code: 124, timedOut: true }); }, timeout);
      child.once("error", (error) => {
        clearTimeout(timer);
        stderr += `Could not start ${invocation.file}: ${error.message}\n`;
        resolve({ code: 1, timedOut: false });
      });
      child.once("exit", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, timedOut: false }); });
    });
    return {
      stdout: stdout.slice(0, 100_000),
      stderr: stderr.slice(0, 100_000),
      code: result.code,
      commandHash: createHash("sha256").update(input.command).digest("hex"),
    };
  },
});

export const shellOperations: FinanceTool[] = [shellRunTool];
