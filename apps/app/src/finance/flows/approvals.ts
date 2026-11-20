import { sha256 } from "../hash";
import type { FlowApproval } from "./schema";

export interface FlowApprovalStore {
  create(input: { runId: string; stepId: string; action: string; summary: string; payload: Record<string, unknown>; proposedBy: string; flow?: { id: string; version: number; hash: string } }): Promise<FlowApproval>;
  get(id: string): Promise<FlowApproval | null>;
  approve(id: string, approver: string, at?: string): Promise<FlowApproval>;
  list(runId?: string): Promise<FlowApproval[]>;
}

export class FlowApprovalError extends Error {
  constructor(readonly code: "not_found" | "not_pending" | "self_approval" | "hash_mismatch", message: string) {
    super(message);
    this.name = "FlowApprovalError";
  }
}

export class MemoryFlowApprovalStore implements FlowApprovalStore {
  protected readonly approvals = new Map<string, FlowApproval>();

  async create(input: { runId: string; stepId: string; action: string; summary: string; payload: Record<string, unknown>; proposedBy: string; flow?: { id: string; version: number; hash: string } }): Promise<FlowApproval> {
    const approval: FlowApproval = {
      id: `fap_${crypto.randomUUID()}`,
      runId: input.runId,
      stepId: input.stepId,
      action: input.action,
      summary: input.summary,
      payload: structuredClone(input.payload),
      payloadHash: await sha256(input.payload),
      ...(input.flow ? { flow: { ...input.flow } } : {}),
      status: "pending",
      proposedBy: input.proposedBy,
      proposedAt: new Date().toISOString(),
    };
    this.approvals.set(approval.id, approval);
    return structuredClone(approval);
  }

  async get(id: string): Promise<FlowApproval | null> {
    return structuredClone(this.approvals.get(id) ?? null);
  }

  async approve(id: string, approver: string, at = new Date().toISOString()): Promise<FlowApproval> {
    const approval = this.approvals.get(id);
    if (!approval) throw new FlowApprovalError("not_found", `Unknown approval: ${id}`);
    if (approval.status !== "pending") throw new FlowApprovalError("not_pending", `Approval ${id} is ${approval.status}.`);
    if (!approver.trim() || approver.trim() === approval.proposedBy.trim()) {
      throw new FlowApprovalError("self_approval", "The proposer cannot approve their own action.");
    }
    const decisionHash = await sha256({ approval: approval.payloadHash, approver: approver.trim(), at, decision: "approved" });
    const next: FlowApproval = {
      ...approval,
      status: "approved",
      approvedBy: approver.trim(),
      approvedAt: at,
      decisionHash,
    };
    this.approvals.set(id, next);
    return structuredClone(next);
  }

  async list(runId?: string): Promise<FlowApproval[]> {
    return [...this.approvals.values()].filter((approval) => runId === undefined || approval.runId === runId).map((approval) => structuredClone(approval));
  }

  async verify(id: string, runId: string, stepId: string, payloadHash: string): Promise<FlowApproval> {
    const approval = await this.get(id);
    if (!approval) throw new FlowApprovalError("not_found", `Unknown approval: ${id}`);
    if (approval.status !== "approved") throw new FlowApprovalError("not_pending", `Approval ${id} is ${approval.status}.`);
    if (approval.runId !== runId || approval.stepId !== stepId || approval.payloadHash !== payloadHash) {
      throw new FlowApprovalError("hash_mismatch", "The approval does not match this flow step payload.");
    }
    return approval;
  }
}

async function pathFor(dir: string, id: string): Promise<string> {
  const { join } = await import("node:path");
  return join(dir, `${id}.json`);
}

export class FileFlowApprovalStore extends MemoryFlowApprovalStore {
  constructor(private readonly dir: string) {
    super();
  }

  private loaded = false;

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const { readdir } = await import("node:fs/promises");
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
      return;
    }
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const { readFile } = await import("node:fs/promises");
      const approval = JSON.parse(await readFile(await pathFor(this.dir, name.slice(0, -5)), "utf8")) as FlowApproval;
      this.approvals.set(approval.id, approval);
    }
  }

  private async persist(approval: FlowApproval): Promise<void> {
    const { mkdir, writeFile, rename } = await import("node:fs/promises");
    const path = await pathFor(this.dir, approval.id);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(approval, null, 2), { mode: 0o600 });
    await rename(temporary, path);
  }

  override async create(input: Parameters<MemoryFlowApprovalStore["create"]>[0]): Promise<FlowApproval> {
    await this.ensureLoaded();
    const approval = await super.create(input);
    await this.persist(approval);
    return approval;
  }

  override async get(id: string): Promise<FlowApproval | null> {
    await this.ensureLoaded();
    return super.get(id);
  }

  override async approve(id: string, approver: string, at?: string): Promise<FlowApproval> {
    await this.ensureLoaded();
    const approval = await super.approve(id, approver, at);
    await this.persist(approval);
    return approval;
  }

  override async list(runId?: string): Promise<FlowApproval[]> {
    await this.ensureLoaded();
    return super.list(runId);
  }
}
