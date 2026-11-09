import { canonicalJson, sha256 } from "../hash";
import { ApprovalError, type ApprovalProposal, type ApprovalProposalInput, type ApprovalStoreLike } from "./types";

async function pathFor(dir: string, id: string): Promise<string> {
  const { join } = await import("node:path");
  return join(dir, `${id}.json`);
}

export class FileApprovalStore implements ApprovalStoreLike {
  private readonly proposals = new Map<string, ApprovalProposal>();
  private loaded = false;

  constructor(private readonly dir: string) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const { readdir, readFile } = await import("node:fs/promises");
    let names: string[] = [];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const proposal = JSON.parse(await readFile(await pathFor(this.dir, name.slice(0, -5)), "utf8")) as ApprovalProposal;
      this.proposals.set(proposal.id, proposal);
    }
  }

  private async persist(proposal: ApprovalProposal): Promise<void> {
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await pathFor(this.dir, proposal.id);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(proposal, null, 2), { mode: 0o600 });
    await rename(temporary, path);
  }

  private require(id: string): ApprovalProposal {
    const proposal = this.proposals.get(id);
    if (!proposal) throw new ApprovalError("not_found", `Unknown proposal: ${id}`);
    return proposal;
  }

  async get(id: string): Promise<ApprovalProposal | null> {
    await this.ensureLoaded();
    return structuredClone(this.proposals.get(id) ?? null);
  }

  async list(): Promise<ApprovalProposal[]> {
    await this.ensureLoaded();
    return [...this.proposals.values()].map((proposal) => structuredClone(proposal));
  }

  async propose(input: ApprovalProposalInput): Promise<ApprovalProposal> {
    await this.ensureLoaded();
    const proposal: ApprovalProposal = {
      id: input.id ?? `apr_${crypto.randomUUID()}`,
      action: input.action,
      summary: input.summary,
      payload: structuredClone(input.payload),
      payloadHash: await sha256(input.payload),
      status: "pending",
      proposedBy: input.proposedBy,
      proposedAt: new Date().toISOString(),
    };
    this.proposals.set(proposal.id, proposal);
    await this.persist(proposal);
    return structuredClone(proposal);
  }

  async approve(id: string, approver: string, at = new Date().toISOString()): Promise<ApprovalProposal> {
    await this.ensureLoaded();
    const proposal = this.require(id);
    if (proposal.status !== "pending") throw new ApprovalError("not_pending", `Proposal ${id} is ${proposal.status}, not pending.`);
    const actorName = process.env.YORAITO_ACTOR_NAME?.trim() || approver.trim();
    const roles = (process.env.YORAITO_ACTOR_ROLES ?? "").split(",").filter(Boolean);
    if (roles.length && !roles.includes("reviewer") && !roles.includes("admin")) throw new ApprovalError("not_approved", "This local actor does not have the reviewer role.");
    // A personal install has one person, so they approve what they prepared. Collaboration turns the separation back on.
    if (process.env.YORAITO_ALLOW_SELF_APPROVAL !== "1" && actorName === proposal.proposedBy.trim()) throw new ApprovalError("self_approval", "The proposer cannot approve their own action.");
    const decisionHash = await sha256({ proposal: proposal.payloadHash, action: proposal.action, approver: actorName, at, decision: "approved" });
    const actorId = process.env.YORAITO_ACTOR_ID?.trim();
    const key = process.env.YORAITO_ACTOR_SIGNING_KEY?.trim();
    let decisionSignature: string | undefined;
    if (key) {
      const { createHmac } = await import("node:crypto");
      decisionSignature = createHmac("sha256", Buffer.from(key, "base64")).update(JSON.stringify({ proposal: proposal.payloadHash, action: proposal.action, actorId, role: "reviewer", at, decision: "approved" })).digest("hex");
    }
    const next: ApprovalProposal = { ...proposal, status: "approved", approvedBy: actorName, ...(actorId ? { approvedById: actorId } : {}), ...(roles.length ? { approvedRole: "reviewer" } : {}), approvedAt: at, decisionHash, ...(decisionSignature ? { decisionSignature } : {}) };
    this.proposals.set(id, next);
    await this.persist(next);
    return structuredClone(next);
  }

  async reject(id: string, reviewer: string, at = new Date().toISOString()): Promise<ApprovalProposal> {
    await this.ensureLoaded();
    const proposal = this.require(id);
    if (proposal.status !== "pending") throw new ApprovalError("not_pending", `Proposal ${id} is ${proposal.status}, not pending.`);
    const next: ApprovalProposal = { ...proposal, status: "rejected", rejectedBy: reviewer.trim(), rejectedAt: at };
    this.proposals.set(id, next);
    await this.persist(next);
    return structuredClone(next);
  }

  async verify(id: string, payload: Record<string, unknown>): Promise<ApprovalProposal> {
    await this.ensureLoaded();
    const proposal = this.require(id);
    if (proposal.status !== "approved" && proposal.status !== "committed") throw new ApprovalError("not_approved", `Proposal ${id} is ${proposal.status}.`);
    if (await sha256(payload) !== proposal.payloadHash) throw new ApprovalError("hash_mismatch", "The payload changed after approval.");
    return structuredClone(proposal);
  }

  async markCommitted(id: string, at = new Date().toISOString()): Promise<ApprovalProposal> {
    await this.ensureLoaded();
    const proposal = this.require(id);
    if (proposal.status !== "approved") throw new ApprovalError("not_approved", `Proposal ${id} is ${proposal.status}, not approved.`);
    const next: ApprovalProposal = { ...proposal, status: "committed", committedAt: at };
    this.proposals.set(id, next);
    await this.persist(next);
    return structuredClone(next);
  }
}

export function contentHash(value: Record<string, unknown>): string {
  return canonicalJson(value);
}
