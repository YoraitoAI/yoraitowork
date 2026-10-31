import { ApprovalStore } from "../approvals";

/** Shared by journal proposal/approval and connector posting in the same engine process. */
export const journalApprovalStore = new ApprovalStore();
