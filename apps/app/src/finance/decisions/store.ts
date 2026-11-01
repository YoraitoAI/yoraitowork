import type { DecisionTable } from "./schema";

export interface DecisionStore {
  save(table: DecisionTable): Promise<DecisionTable>;
  get(id: string, version?: number): Promise<DecisionTable | null>;
  list(): Promise<DecisionTable[]>;
}

export class MemoryDecisionStore implements DecisionStore {
  private readonly tables = new Map<string, DecisionTable>();

  async save(table: DecisionTable): Promise<DecisionTable> {
    this.tables.set(`${table.id}@${table.version}`, structuredClone(table));
    return structuredClone(table);
  }

  async get(id: string, version?: number): Promise<DecisionTable | null> {
    if (version !== undefined) return structuredClone(this.tables.get(`${id}@${version}`) ?? null);
    const versions = [...this.tables.values()].filter((table) => table.id === id).sort((a, b) => b.version - a.version);
    return versions[0] ? structuredClone(versions[0]) : null;
  }

  async list(): Promise<DecisionTable[]> {
    const latest = new Map<string, DecisionTable>();
    for (const table of this.tables.values()) {
      const current = latest.get(table.id);
      if (!current || table.version > current.version) latest.set(table.id, table);
    }
    return [...latest.values()].map((table) => structuredClone(table));
  }
}

export class FileDecisionStore implements DecisionStore {
  constructor(private readonly dir: string) {}

  private async file(id: string, version: number): Promise<string> {
    const { join } = await import("node:path");
    return join(this.dir, `${id}@${version}.json`);
  }

  async save(table: DecisionTable): Promise<DecisionTable> {
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await this.file(table.id, table.version);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(table, null, 2), { mode: 0o600 });
    await rename(temporary, path);
    return structuredClone(table);
  }

  async get(id: string, version?: number): Promise<DecisionTable | null> {
    const { readFile } = await import("node:fs/promises");
    if (version !== undefined) {
      try { return JSON.parse(await readFile(await this.file(id, version), "utf8")) as DecisionTable; }
      catch (error) { if ((error as { code?: string }).code === "ENOENT") return null; throw error; }
    }
    return (await this.list()).find((table) => table.id === id) ?? null;
  }

  async list(): Promise<DecisionTable[]> {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
    const tables = (await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try { return JSON.parse(await readFile(join(this.dir, name), "utf8")) as DecisionTable; } catch { return null; }
    }))).filter((table): table is DecisionTable => Boolean(table));
    const latest = new Map<string, DecisionTable>();
    for (const table of tables) { const current = latest.get(table.id); if (!current || table.version > current.version) latest.set(table.id, table); }
    return [...latest.values()];
  }
}

export function decisionStoreFromEnv(): DecisionStore {
  const dir = typeof process !== "undefined" ? process.env.YORAITO_DECISION_DIR?.trim() : "";
  return dir ? new FileDecisionStore(dir) : new MemoryDecisionStore();
}
