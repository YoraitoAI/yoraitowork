import { SourceSyncState, type SourceSyncStore } from "./types";

function key(connectionId: string, scopeId: string): string {
  return `${connectionId}:${scopeId}`;
}

export class MemorySourceSyncStore implements SourceSyncStore {
  private readonly states = new Map<string, SourceSyncState>();
  async get(connectionId: string, scopeId: string) {
    const state = this.states.get(key(connectionId, scopeId));
    return state ? structuredClone(state) : null;
  }
  async save(state: SourceSyncState) { this.states.set(key(state.connectionId, state.scopeId), structuredClone(state)); return structuredClone(state); }
  async list() { return [...this.states.values()].map((state) => structuredClone(state)); }
}

export class FileSourceSyncStore implements SourceSyncStore {
  constructor(private readonly dir: string) {}
  private async path(connectionId: string, scopeId: string) {
    const { createHash } = await import("node:crypto");
    const { join } = await import("node:path");
    return join(this.dir, `${createHash("sha256").update(key(connectionId, scopeId)).digest("hex")}.json`);
  }
  async get(connectionId: string, scopeId: string) {
    const { readFile } = await import("node:fs/promises");
    try { return JSON.parse(await readFile(await this.path(connectionId, scopeId), "utf8")) as SourceSyncState; }
    catch (error) { if ((error as { code?: string }).code === "ENOENT") return null; throw error; }
  }
  async save(state: SourceSyncState) {
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await this.path(state.connectionId, state.scopeId);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    await rename(temporary, path);
    return structuredClone(state);
  }
  async list() {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
    const states = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try { return JSON.parse(await readFile(join(this.dir, name), "utf8")) as SourceSyncState; } catch { return null; }
    }));
    return states.filter((state): state is SourceSyncState => Boolean(state));
  }
}
