import type { FlowStepReceipt } from "./schema";

export interface FlowReplayStore {
  get(key: string): Promise<FlowStepReceipt | null>;
  set(key: string, receipt: FlowStepReceipt): Promise<void>;
}

export class MemoryFlowReplayStore implements FlowReplayStore {
  private readonly entries = new Map<string, FlowStepReceipt>();

  async get(key: string): Promise<FlowStepReceipt | null> {
    const value = this.entries.get(key);
    return value ? structuredClone(value) : null;
  }

  async set(key: string, receipt: FlowStepReceipt): Promise<void> {
    this.entries.set(key, structuredClone(receipt));
  }
}

export class FileFlowReplayStore implements FlowReplayStore {
  constructor(private readonly dir: string) {}

  private async path(key: string): Promise<string> {
    const { join } = await import("node:path");
    return join(this.dir, `${key}.json`);
  }

  async get(key: string): Promise<FlowStepReceipt | null> {
    const { readFile } = await import("node:fs/promises");
    try {
      return JSON.parse(await readFile(await this.path(key), "utf8")) as FlowStepReceipt;
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return null;
      throw error;
    }
  }

  async set(key: string, receipt: FlowStepReceipt): Promise<void> {
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await this.path(key);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(receipt, null, 2), { mode: 0o600 });
    await rename(temporary, path);
  }
}
