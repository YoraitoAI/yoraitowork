import { sha256 } from "../hash";
import type { ActorStamp } from "../actor";

export type FlowLedgerEvent = {
  seq: number;
  at: string;
  runId: string;
  type: string;
  data: Record<string, unknown>;
  /** Who performed the action. Covered by the hash; absent on events written before actors were recorded. */
  actor?: ActorStamp;
  prevHash: string;
  hash: string;
};

export type LedgerAppendInput = { runId: string; type: string; data?: Record<string, unknown>; at?: string; actor?: ActorStamp | null };

/** The fields a hash covers. `actor` is included only when present so older ledgers still verify. */
export function eventHashPayload(event: Pick<FlowLedgerEvent, "seq" | "at" | "runId" | "type" | "data" | "prevHash"> & { actor?: ActorStamp | null }) {
  return {
    seq: event.seq, at: event.at, runId: event.runId, type: event.type, data: event.data, prevHash: event.prevHash,
    ...(event.actor ? { actor: event.actor } : {}),
  };
}

export interface FlowLedger {
  append(input: LedgerAppendInput): Promise<FlowLedgerEvent>;
  read(): Promise<FlowLedgerEvent[]>;
  verify(): Promise<{ ok: boolean; error?: string }>;
}

export class MemoryFlowLedger implements FlowLedger {
  private events: FlowLedgerEvent[] = [];

  async append(input: LedgerAppendInput): Promise<FlowLedgerEvent> {
    const previous = this.events.at(-1);
    const seq = (previous?.seq ?? 0) + 1;
    const at = input.at ?? new Date().toISOString();
    const data = input.data ?? {};
    const prevHash = previous?.hash ?? "0".repeat(64);
    const actor = input.actor ?? undefined;
    const hash = await sha256(eventHashPayload({ seq, at, runId: input.runId, type: input.type, data, prevHash, actor }));
    const event: FlowLedgerEvent = { seq, at, runId: input.runId, type: input.type, data, ...(actor ? { actor } : {}), prevHash, hash };
    this.events.push(event);
    return structuredClone(event);
  }

  async read(): Promise<FlowLedgerEvent[]> {
    return structuredClone(this.events);
  }

  async verify(): Promise<{ ok: boolean; error?: string }> {
    return verifyEvents(await this.read());
  }
}

export class FileFlowLedger implements FlowLedger {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {}

  async read(): Promise<FlowLedgerEvent[]> {
    const { readFile } = await import("node:fs/promises");
    try {
      const text = await readFile(this.path, "utf8");
      return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as FlowLedgerEvent);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return [];
      throw error;
    }
  }

  async append(input: LedgerAppendInput): Promise<FlowLedgerEvent> {
    const task = async () => {
      const { appendFile, mkdir } = await import("node:fs/promises");
      const { dirname } = await import("node:path");
      const events = await this.read();
      const previous = events.at(-1);
      const seq = (previous?.seq ?? 0) + 1;
      const at = input.at ?? new Date().toISOString();
      const data = input.data ?? {};
      const prevHash = previous?.hash ?? "0".repeat(64);
      const actor = input.actor ?? undefined;
      const hash = await sha256(eventHashPayload({ seq, at, runId: input.runId, type: input.type, data, prevHash, actor }));
      const event: FlowLedgerEvent = { seq, at, runId: input.runId, type: input.type, data, ...(actor ? { actor } : {}), prevHash, hash };
      await mkdir(dirname(this.path), { recursive: true });
      await appendFile(this.path, `${JSON.stringify(event)}\n`, { mode: 0o600 });
      return event;
    };
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async verify(): Promise<{ ok: boolean; error?: string }> {
    return verifyEvents(await this.read());
  }
}

export async function verifyEvents(events: FlowLedgerEvent[]): Promise<{ ok: boolean; error?: string }> {
  let prevHash = "0".repeat(64);
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    if (event.seq !== index + 1) return { ok: false, error: `event ${index}: sequence is ${event.seq}` };
    if (event.prevHash !== prevHash) return { ok: false, error: `event ${event.seq}: prevHash mismatch` };
    const hash = await sha256(eventHashPayload(event));
    if (hash !== event.hash) return { ok: false, error: `event ${event.seq}: hash mismatch` };
    prevHash = event.hash;
  }
  return { ok: true };
}
