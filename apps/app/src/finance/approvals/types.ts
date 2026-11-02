export type ApprovalStatus = "pending" | "approved" | "rejected" | "committed";

export type ApprovalProposal = {
  id: string;
  action: string;
  summary: string;
  payload: Record<string, unknown>;
  payloadHash: string;
  status: ApprovalStatus;
  proposedBy: string;
  proposedAt: string;
  approvedBy?: string;
  approvedById?: string;
  approvedRole?: string;
  approvedAt?: string;
  decisionSignature?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  committedAt?: string;
  decisionHash?: string;
};

export type ApprovalErrorCode =
  | "not_found"
  | "not_pending"
  | "self_approval"
  | "hash_mismatch"
  | "not_approved";

export class ApprovalError extends Error {
  constructor(readonly code: ApprovalErrorCode, message: string) {
    super(message);
    this.name = "ApprovalError";
  }
}


export type ApprovalProposalInput = {
  action: string;
  summary: string;
  payload: Record<string, unknown>;
  proposedBy: string;
  id?: string;
};

/** Sync or persistent implementations both satisfy the journal workflow. */
export interface ApprovalStoreLike {
  get(id: string): ApprovalProposal | null | Promise<ApprovalProposal | null>;
  list(): ApprovalProposal[] | Promise<ApprovalProposal[]>;
  propose(input: ApprovalProposalInput): Promise<ApprovalProposal>;
  approve(id: string, approver: string, at?: string): Promise<ApprovalProposal>;
  reject(id: string, reviewer: string, at?: string): ApprovalProposal | Promise<ApprovalProposal>;
  verify(id: string, payload: Record<string, unknown>): Promise<ApprovalProposal>;
  markCommitted(id: string, at?: string): ApprovalProposal | Promise<ApprovalProposal>;
}
