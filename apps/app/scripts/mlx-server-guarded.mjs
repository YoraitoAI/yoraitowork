import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";

const MB = 1024 * 1024;
const model = process.env.MLX_MODEL || "mlx-community/Qwen3.5-4B-MLX-4bit";
const port = Number(process.env.MLX_PORT || 18111);
const minFreeMb = Number(process.env.MLX_MIN_FREE_MB || 6_000);
const maxRssMb = Number(process.env.MLX_MAX_RSS_MB || 10_240);
const cacheBytes = Number(process.env.MLX_PROMPT_CACHE_BYTES || 1_073_741_824);
const kvBits = Number(process.env.MLX_KV_BITS || 4);
const server = process.env.MLX_SERVER || "/Users/vikash/.local/bin/mlx_lm.server";

function availableMb() {
  if (process.platform !== "darwin") return Math.round(os.freemem() / MB);
  const output = execFileSync("vm_stat", { encoding: "utf8" });
  const pageSize = Number(/page size of (\d+) bytes/.exec(output)?.[1] || 16384);
  const pages = (label) => Number(new RegExp(`^${label}:\\s+(\\d+)`, "m").exec(output)?.[1] || 0);
  const available = (pages("Pages free") + pages("Pages inactive") + pages("Pages speculative")) * pageSize;
  return Math.round(available / MB);
}

function rssMb(pid) {
  try {
    const value = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim();
    return Math.round(Number(value || 0) / 1024);
  } catch { return 0; }
}

if (!existsSync(server)) throw new Error(`MLX server not found at ${server}. Set MLX_SERVER.`);
const free = availableMb();
console.log(JSON.stringify({ event: "preflight", model, freeMb: free, minFreeMb, maxRssMb, kvBits, cacheBytes }));
if (free < minFreeMb) throw new Error(`Refusing to start MLX: ${free} MB available, ${minFreeMb} MB required.`);

const args = [
  "--model", model,
  "--host", "127.0.0.1",
  "--port", String(port),
  "--max-tokens", process.env.MLX_MAX_TOKENS || "2048",
  "--decode-concurrency", "1",
  "--prompt-concurrency", "1",
  "--prompt-cache-size", "1",
  "--prompt-cache-bytes", String(cacheBytes),
  "--log-level", "WARNING",
];
if (kvBits > 0) args.push("--kv-bits", String(kvBits));
const child = spawn(server, args, { stdio: "inherit", env: process.env });
let stopping = false;
const stop = (signal = "SIGTERM") => {
  if (stopping) return;
  stopping = true;
  child.kill(signal);
  setTimeout(() => child.kill("SIGKILL"), 3_000).unref?.();
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.once("exit", (code) => process.exit(code ?? 0));

const timer = setInterval(() => {
  const rss = rssMb(child.pid);
  const available = availableMb();
  if (rss > maxRssMb) {
    console.error(JSON.stringify({ event: "rss_limit", rssMb: rss, maxRssMb }));
    stop("SIGKILL");
    process.exitCode = 1;
  } else if (available < 1_500) {
    console.error(JSON.stringify({ event: "low_memory", freeMb: available }));
    stop("SIGKILL");
    process.exitCode = 1;
  } else if (rss > 0) {
    console.log(JSON.stringify({ event: "memory", rssMb: rss, freeMb: available }));
  }
}, 2_000);
timer.unref?.();
