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
  approvedAt?: string;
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
