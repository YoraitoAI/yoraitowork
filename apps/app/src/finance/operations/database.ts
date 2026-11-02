import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

function assertReadOnly(sql: string) {
  const statement = sql.trim();
  if (!/^(select|with)\b/i.test(statement) || /;\s*\S/.test(statement)) throw new Error("Only a single read-only SELECT or WITH query is allowed.");
}

async function runCli(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const { spawn } = await import("node:child_process");
  const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
  child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
  const code = await new Promise<number>((resolve) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(124); }, 30_000);
    child.once("error", () => { clearTimeout(timer); resolve(1); });
    child.once("exit", (status) => { clearTimeout(timer); resolve(status ?? 1); });
  });
  return { stdout, stderr, code };
}

function tabRows(stdout: string, limit: number) {
  const lines = stdout.replace(/\r/g, "").split("\n").filter((line) => line.length > 0);
  if (!lines.length) return { columns: [], rows: [], truncated: false };
  const columns = lines[0].split("\t");
  const rows = lines.slice(1).map((line) => Object.fromEntries(columns.map((column, index) => [column, line.split("\t")[index] ?? ""])));
  return { columns, rows: rows.slice(0, limit), truncated: rows.length > limit };
}

const postgres = defineFinanceTool({
  name: "query.postgres",
  title: "Query a Postgres database",
  description: "Run one read-only SELECT/WITH query through psql. The connection URL comes from YORAITO_POSTGRES_URL, never from model-visible arguments.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ sql: z.string().min(1), limit: z.number().int().positive().max(50_000).optional() }),
  outputSchema: z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.unknown())), truncated: z.boolean() }),
  async run(input) {
    assertReadOnly(input.sql);
    const url = process.env.YORAITO_POSTGRES_URL?.trim();
    if (!url) throw new Error("Postgres is not configured. Set YORAITO_POSTGRES_URL.");
    const command = process.env.YORAITO_PSQL_BIN?.trim() || "psql";
    const result = await runCli(command, ["-X", "-A", "-F", "\t", "-v", "ON_ERROR_STOP=1", "--dbname", url, "-c", `SET default_transaction_read_only = on; ${input.sql}`], process.env);
    if (result.code !== 0) throw new Error(`Postgres query failed with code ${result.code}: ${result.stderr.slice(0, 500)}`);
    return tabRows(result.stdout, input.limit ?? 10_000);
  },
});

const mysql = defineFinanceTool({
  name: "query.mysql",
  title: "Query a MySQL database",
  description: "Run one read-only SELECT/WITH query through the mysql client. The connection URL comes from YORAITO_MYSQL_URL, never from model-visible arguments.",
  category: "data",
  sideEffect: "read",
  inputSchema: z.object({ sql: z.string().min(1), limit: z.number().int().positive().max(50_000).optional() }),
  outputSchema: z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.unknown())), truncated: z.boolean() }),
  async run(input) {
    assertReadOnly(input.sql);
    const url = process.env.YORAITO_MYSQL_URL?.trim();
    if (!url) throw new Error("MySQL is not configured. Set YORAITO_MYSQL_URL.");
    const parsed = new URL(url);
    if (parsed.protocol !== "mysql:") throw new Error("YORAITO_MYSQL_URL must use mysql://.");
    const command = process.env.YORAITO_MYSQL_BIN?.trim() || "mysql";
    const result = await runCli(command, ["--batch", "--raw", "-h", parsed.hostname, "-P", parsed.port || "3306", "-u", decodeURIComponent(parsed.username), parsed.pathname.replace(/^\//, ""), "-e", `SET SESSION TRANSACTION READ ONLY; ${input.sql}`], { ...process.env, MYSQL_PWD: decodeURIComponent(parsed.password) });
    if (result.code !== 0) throw new Error(`MySQL query failed with code ${result.code}: ${result.stderr.slice(0, 500)}`);
    return tabRows(result.stdout, input.limit ?? 10_000);
  },
});

export const databaseOperations: FinanceTool[] = [postgres, mysql];
