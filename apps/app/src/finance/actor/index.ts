export const financeRoles = ["admin", "preparer", "reviewer", "auditor"] as const;
export type FinanceRole = typeof financeRoles[number];

export type LocalActor = {
  id: string;
  name: string;
  roles: FinanceRole[];
};

export function canPrepare(actor: Pick<LocalActor, "roles">): boolean {
  return actor.roles.includes("admin") || actor.roles.includes("preparer");
}

export function canReview(actor: Pick<LocalActor, "roles">): boolean {
  return actor.roles.includes("admin") || actor.roles.includes("reviewer");
}

export function canAudit(actor: Pick<LocalActor, "roles">): boolean {
  return actor.roles.includes("admin") || actor.roles.includes("auditor");
}
