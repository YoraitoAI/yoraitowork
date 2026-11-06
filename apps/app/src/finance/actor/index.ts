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

/** Who performed an action, as recorded in the audit ledger. */
export type ActorStamp = { id: string; name?: string; roles?: string[] };

/** The acting user from the environment the desktop sets from the OS account, or null when none is configured. */
export function actorFromEnv(env: Record<string, string | undefined> = process.env): ActorStamp | null {
  const id = env.YORAITO_ACTOR_ID?.trim();
  if (!id) return null;
  const name = env.YORAITO_ACTOR_NAME?.trim();
  const roles = (env.YORAITO_ACTOR_ROLES ?? "").split(",").map((role) => role.trim()).filter(Boolean);
  return { id, ...(name ? { name } : {}), ...(roles.length ? { roles } : {}) };
}
