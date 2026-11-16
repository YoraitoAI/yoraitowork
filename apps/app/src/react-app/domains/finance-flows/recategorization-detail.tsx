/** @jsxImportSource react */

/**
 * What an approver is asked to approve when a QuickBooks recategorisation is proposed: which transaction, and for each line,
 * its amount and the account it moves from and to. The one-line summary cuts off after a few lines; this does not.
 */
export type RecategorizationView = {
  transaction: string;
  total: string;
  changes: Array<{ line: string; description: string; amount: string; from: string; to: string }>;
};

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Reads a proposal's payload. Returns null when it is not a recategorisation, or is malformed (nothing is guessed). */
export function describeRecategorization(payload: unknown): RecategorizationView | null {
  if (!isRecord(payload) || !isRecord(payload.plan)) return null;
  const plan = payload.plan;
  if (!Array.isArray(plan.changes) || plan.changes.length === 0) return null;
  if (typeof plan.entity !== "string" || typeof plan.id !== "string" || typeof plan.totalAmt !== "number") return null;
  const changes: RecategorizationView["changes"] = [];
  for (const change of plan.changes) {
    if (!isRecord(change) || typeof change.lineId !== "string" || typeof change.amount !== "number") return null;
    const fromId = text(change.fromAccountId);
    const toId = text(change.toAccountId);
    if (!fromId || !toId) return null;
    changes.push({
      line: change.lineId,
      description: text(change.description),
      amount: money(change.amount),
      from: text(change.fromAccountName) || `account ${fromId}`,
      to: text(change.toAccountName) || `account ${toId}`,
    });
  }
  return {
    transaction: `${plan.entity} ${plan.id}${text(plan.txnDate) ? ` · ${text(plan.txnDate)}` : ""}`,
    total: money(plan.totalAmt),
    changes,
  };
}

export function RecategorizationDetail({ payload, status }: { payload: unknown; status: string }) {
  const view = describeRecategorization(payload);
  if (!view) return null;
  return (
    <div className="basis-full space-y-1 border-t border-border pt-2 text-xs" data-recategorization>
      <div className="text-muted-foreground">QuickBooks {view.transaction} · total {view.total} (amounts do not change; only the account does)</div>
      <ul className="space-y-0.5">
        {view.changes.map((change) => (
          <li key={change.line} className="flex flex-wrap gap-x-2" data-recategorization-line={change.line}>
            <span className="font-mono text-muted-foreground">Line {change.line}</span>
            {change.description ? <span>{change.description}</span> : null}
            <span className="tabular-nums">{change.amount}</span>
            <span>{change.from} → <strong>{change.to}</strong></span>
          </li>
        ))}
      </ul>
      {status === "approved" ? <p className="text-muted-foreground">Approved. QuickBooks is changed when the flow's apply step runs, and only if the transaction has not changed since.</p> : null}
      {status === "committed" ? <p className="text-muted-foreground">Applied in QuickBooks.</p> : null}
    </div>
  );
}
