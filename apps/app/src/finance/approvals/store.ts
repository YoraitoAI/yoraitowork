import { canonicalJson, sha256 } from "../hash";
import { ApprovalError, type ApprovalProposal } from "./types";

export type ProposeInput = {
  action: string;
  summary: string;
  payload: Record<string, unknown>;
  proposedBy: string;
  id?: string;
};

/**
 * In-memory approval rail. Every decision is bound to the exact payload hash.
 * A later persistence adapter must write the same shape before writes are enabled.
 */
export class ApprovalStore {
  private readonly proposals = new Map<string, ApprovalProposal>();

  async propose(input: ProposeInput): Promise<ApprovalProposal> {
    const hash = await sha256(input.payload);
    const proposal: ApprovalProposal = {
      id: input.id ?? `apr_${crypto.randomUUID()}`,
      action: input.action,
      summary: input.summary,
      payload: structuredClone(input.payload),
      payloadHash: hash,
      status: "pending",
      proposedBy: input.proposedBy,
      proposedAt: new Date().toISOString(),
    };
    this.proposals.set(proposal.id, proposal);
    return structuredClone(proposal);
  }

  get(id: string): ApprovalProposal | null {
    const proposal = this.proposals.get(id);
    return proposal ? structuredClone(proposal) : null;
  }

  list(): ApprovalProposal[] {
    return [...this.proposals.values()].map((proposal) => structuredClone(proposal));
  }

  async approve(id: string, approver: string, at = new Date().toISOString()): Promise<ApprovalProposal> {
    const proposal = this.require(id);
    if (proposal.status !== "pending") {
      throw new ApprovalError("not_pending", `Proposal ${id} is ${proposal.status}, not pending.`);
    }
    // A personal install has one person, so they approve what they prepared. Collaboration turns the separation back on.
    if (process.env.YORAITO_ALLOW_SELF_APPROVAL !== "1" && approver.trim() === proposal.proposedBy.trim()) {
      throw new ApprovalError("self_approval", "The proposer cannot approve their own action.");
    }
    const decisionHash = await sha256({
      proposal: proposal.payloadHash,
      action: proposal.action,
      approver: approver.trim(),
      at,
      decision: "approved",
    });
    const updated: ApprovalProposal = {
      ...proposal,
      status: "approved",
      approvedBy: approver.trim(),
      approvedAt: at,
      decisionHash,
    };
    this.proposals.set(id, updated);
    return structuredClone(updated);
  }

  reject(id: string, reviewer: string, at = new Date().toISOString()): ApprovalProposal {
    const proposal = this.require(id);
    if (proposal.status !== "pending") {
      throw new ApprovalError("not_pending", `Proposal ${id} is ${proposal.status}, not pending.`);
    }
    const updated: ApprovalProposal = {
      ...proposal,
      status: "rejected",
      rejectedBy: reviewer.trim(),
      rejectedAt: at,
    };
    this.proposals.set(id, updated);
    return structuredClone(updated);
  }

  async verify(id: string, payload: Record<string, unknown>): Promise<ApprovalProposal> {
    const proposal = this.require(id);
    if (proposal.status !== "approved" && proposal.status !== "committed") {
      throw new ApprovalError("not_approved", `Proposal ${id} is ${proposal.status}.`);
    }
    if (await sha256(payload) !== proposal.payloadHash) {
      throw new ApprovalError("hash_mismatch", "The payload changed after approval.");
    }
    return structuredClone(proposal);
  }

  markCommitted(id: string, at = new Date().toISOString()): ApprovalProposal {
    const proposal = this.require(id);
    if (proposal.status !== "approved") {
      throw new ApprovalError("not_approved", `Proposal ${id} is ${proposal.status}, not approved.`);
    }
    const updated = { ...proposal, status: "committed" as const, committedAt: at };
    this.proposals.set(id, updated);
    return structuredClone(updated);
  }

  private require(id: string): ApprovalProposal {
    const proposal = this.proposals.get(id);
    if (!proposal) throw new ApprovalError("not_found", `Unknown proposal: ${id}`);
    return proposal;
  }
}

export function contentHash(value: Record<string, unknown>): string {
  return canonicalJson(value);
}
