import type { FlowDefinition, FlowRunManifest, FlowRunState } from "./schema";

export interface FlowStore {
  save(flow: FlowDefinition): Promise<FlowDefinition>;
  get(id: string, version?: number): Promise<FlowDefinition | null>;
  list(): Promise<FlowDefinition[]>;
}

export interface FlowRunStore {
  save(run: FlowRunManifest): Promise<void>;
  get(runId: string): Promise<FlowRunManifest | null>;
  list(flowId?: string): Promise<FlowRunManifest[]>;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryFlowStore implements FlowStore {
  private readonly flows = new Map<string, FlowDefinition>();

  async save(flow: FlowDefinition): Promise<FlowDefinition> {
    this.flows.set(`${flow.id}@${flow.version}`, clone(flow));
    return clone(flow);
  }

  async get(id: string, version?: number): Promise<FlowDefinition | null> {
    if (version !== undefined) return clone(this.flows.get(`${id}@${version}`) ?? null);
    const versions = [...this.flows.values()].filter((flow) => flow.id === id).sort((a, b) => b.version - a.version);
    return versions[0] ? clone(versions[0]) : null;
  }

  async list(): Promise<FlowDefinition[]> {
    const latest = new Map<string, FlowDefinition>();
    for (const flow of this.flows.values()) {
      const current = latest.get(flow.id);
      if (!current || flow.version > current.version) latest.set(flow.id, flow);
    }
    return [...latest.values()].map(clone);
  }
}

export class MemoryFlowRunStore implements FlowRunStore {
  private readonly runs = new Map<string, FlowRunManifest>();

  async save(run: FlowRunManifest): Promise<void> {
    this.runs.set(run.runId, clone(run));
  }

  async get(runId: string): Promise<FlowRunManifest | null> {
    return clone(this.runs.get(runId) ?? null);
  }

  async list(flowId?: string): Promise<FlowRunManifest[]> {
    return [...this.runs.values()]
      .filter((run) => flowId === undefined || run.flowId === flowId)
      .map(clone);
  }
}

async function pathFor(dir: string, name: string): Promise<string> {
  const { join } = await import("node:path");
  return join(dir, name);
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const { mkdir, writeFile, rename } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  const temporary = `${path}.${process.pid}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(temporary, path);
}

async function readJson<T>(path: string): Promise<T | null> {
  const { readFile } = await import("node:fs/promises");
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw error;
  }
}

export class FileFlowStore implements FlowStore {
  constructor(private readonly dir: string) {}

  async save(flow: FlowDefinition): Promise<FlowDefinition> {
    await writeJson(await pathFor(this.dir, `${flow.id}@${flow.version}.json`), flow);
    return clone(flow);
  }

  async get(id: string, version?: number): Promise<FlowDefinition | null> {
    if (version !== undefined) return readJson<FlowDefinition>(await pathFor(this.dir, `${id}@${version}.json`));
    const flows = await this.list();
    return flows.find((flow) => flow.id === id) ?? null;
  }

  async list(): Promise<FlowDefinition[]> {
    const { readdir } = await import("node:fs/promises");
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
    const flows = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => readJson<FlowDefinition>(await pathFor(this.dir, name))));
    const latest = new Map<string, FlowDefinition>();
    for (const flow of flows) {
      if (!flow) continue;
      const current = latest.get(flow.id);
      if (!current || flow.version > current.version) latest.set(flow.id, flow);
    }
    return [...latest.values()];
  }
}

export class FileFlowRunStore implements FlowRunStore {
  constructor(private readonly dir: string) {}

  async save(run: FlowRunManifest): Promise<void> {
    await writeJson(await pathFor(this.dir, `${run.runId}.json`), run);
  }

  async get(runId: string): Promise<FlowRunManifest | null> {
    return readJson<FlowRunManifest>(await pathFor(this.dir, `${runId}.json`));
  }

  async list(flowId?: string): Promise<FlowRunManifest[]> {
    const { readdir } = await import("node:fs/promises");
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
    const runs = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => readJson<FlowRunManifest>(await pathFor(this.dir, name))));
    return runs.filter((run): run is FlowRunManifest => Boolean(run) && (flowId === undefined || run?.flowId === flowId));
  }
}


export interface FlowRunStateStore {
  save(state: FlowRunState): Promise<void>;
  get(runId: string): Promise<FlowRunState | null>;
  delete(runId: string): Promise<void>;
}

export class MemoryFlowRunStateStore implements FlowRunStateStore {
  private readonly states = new Map<string, FlowRunState>();

  async save(state: FlowRunState): Promise<void> {
    this.states.set(state.runId, structuredClone(state));
  }

  async get(runId: string): Promise<FlowRunState | null> {
    return structuredClone(this.states.get(runId) ?? null);
  }

  async delete(runId: string): Promise<void> {
    this.states.delete(runId);
  }
}

export class FileFlowRunStateStore implements FlowRunStateStore {
  constructor(private readonly dir: string) {}

  async save(state: FlowRunState): Promise<void> {
    await writeJson(await pathFor(this.dir, `${state.runId}.json`), state);
  }

  async get(runId: string): Promise<FlowRunState | null> {
    return readJson<FlowRunState>(await pathFor(this.dir, `${runId}.json`));
  }

  async delete(runId: string): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(await pathFor(this.dir, `${runId}.json`), { force: true });
  }
}


export interface FlowDraftStore {
  save(flow: FlowDefinition): Promise<FlowDefinition>;
  list(): Promise<FlowDefinition[]>;
  get(id: string): Promise<FlowDefinition | null>;
  delete(id: string): Promise<void>;
}

export class MemoryFlowDraftStore implements FlowDraftStore {
  private readonly drafts = new Map<string, FlowDefinition>();

  async save(flow: FlowDefinition): Promise<FlowDefinition> {
    this.drafts.set(flow.id, structuredClone(flow));
    return structuredClone(flow);
  }

  async list(): Promise<FlowDefinition[]> {
    return [...this.drafts.values()].map((flow) => structuredClone(flow));
  }

  async get(id: string): Promise<FlowDefinition | null> {
    return structuredClone(this.drafts.get(id) ?? null);
  }

  async delete(id: string): Promise<void> {
    this.drafts.delete(id);
  }
}

export class FileFlowDraftStore implements FlowDraftStore {
  constructor(private readonly dir: string) {}

  async save(flow: FlowDefinition): Promise<FlowDefinition> {
    await writeJson(await pathFor(this.dir, `${flow.id}.json`), flow);
    return structuredClone(flow);
  }

  async list(): Promise<FlowDefinition[]> {
    const { readdir } = await import("node:fs/promises");
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
    const flows = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => readJson<FlowDefinition>(await pathFor(this.dir, name))));
    return flows.filter((flow): flow is FlowDefinition => Boolean(flow));
  }

  async get(id: string): Promise<FlowDefinition | null> {
    return readJson<FlowDefinition>(await pathFor(this.dir, `${id}.json`));
  }

  async delete(id: string): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(await pathFor(this.dir, `${id}.json`), { force: true });
  }
}
