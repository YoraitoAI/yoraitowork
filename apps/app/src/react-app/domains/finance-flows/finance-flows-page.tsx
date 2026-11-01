/** @jsxImportSource react */
import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { desktopBridge } from "@/app/lib/desktop";

type FlowSummary = {
  id: string;
  name: string;
  version: number;
  pack?: string;
  frozenHash?: string;
  inputSlots?: Array<{ name: string; label: string; required?: boolean }>;
};

type RunSummary = {
  runId: string;
  flowId: string;
  flowVersion: number;
  finishedAt: string;
  runHash: string;
  outputs?: Record<string, unknown>;
};

type ApprovalSummary = {
  id: string;
  runId: string;
  stepId: string;
  action: string;
  summary: string;
  payloadHash: string;
  status: "pending" | "approved" | "rejected";
  proposedAt: string;
  approvedBy?: string;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function FinanceFlowsPage({ onClose }: { onClose?: () => void } = {}) {
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [approvals, setApprovals] = useState<ApprovalSummary[]>([]);
  const [actor, setActor] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!window.__OPENWORK_ELECTRON__) return;
    setError("");
    try {
      const [nextFlows, nextRuns, nextApprovals, identity] = await Promise.all([
        desktopBridge.financeFlowList(),
        desktopBridge.financeFlowRuns(),
        desktopBridge.financeFlowApprovals(),
        desktopBridge.financeLocalActor(),
      ]);
      setFlows(nextFlows as FlowSummary[]);
      setRuns((nextRuns as RunSummary[]).slice().sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, 20));
      setApprovals(nextApprovals as ApprovalSummary[]);
      setActor((current) => current || (identity as { username: string }).username);
    } catch (nextError) {
      setError(errorText(nextError));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (flow: FlowSummary) => {
    setBusy(flow.id);
    setMessage("");
    setError("");
    try {
      const required = (flow.inputSlots ?? []).filter((slot) => slot.required !== false);
      const inputs = required.length
        ? JSON.parse(window.prompt(`Inputs for ${flow.name} as JSON`, "{}") ?? "{}") as Record<string, unknown>
        : {};
      const result = await desktopBridge.financeFlowRunStored(flow.id, inputs) as { status?: string; paused?: { message?: string } };
      setMessage(result.status === "ok" ? `${flow.name} completed.` : result.paused?.message ?? `${flow.name} is ${result.status ?? "unknown"}.`);
      await load();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setBusy("");
    }
  };

  const approve = async (approval: ApprovalSummary) => {
    setBusy(approval.id);
    setMessage("");
    setError("");
    try {
      await desktopBridge.financeFlowApprove(approval.id, actor);
      setMessage(`Approved ${approval.id}`);
      await load();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setBusy("");
    }
  };

  const resume = async (approval: ApprovalSummary) => {
    setBusy(approval.id);
    setMessage("");
    setError("");
    try {
      const result = await desktopBridge.financeFlowResume(approval.runId, approval.id) as { status?: string; paused?: { message?: string } };
      setMessage(result.status === "ok" ? `Run ${approval.runId} completed.` : result.paused?.message ?? `Run ${approval.runId} is ${result.status ?? "unknown"}.`);
      await load();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setBusy("");
    }
  };

  const pending = approvals.filter((approval) => approval.status === "pending");
  const approved = approvals.filter((approval) => approval.status === "approved");

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-6 py-8 sm:px-8" data-finance-flows-page>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Flows</h1>
          <p className="mt-1 text-sm text-muted-foreground">Run frozen processes, inspect receipts, and approve write steps.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground" htmlFor="flow-actor">Approver</label>
          <input
            id="flow-actor"
            className="h-8 w-40 rounded-md border border-border bg-background px-2 text-sm"
            value={actor}
            onChange={(event) => setActor(event.target.value)}
          />
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={Boolean(busy)}>
            <RefreshCw className="size-3.5" /> Refresh
          </Button>
          {onClose ? <Button variant="ghost" size="sm" onClick={onClose}>Back to chat</Button> : null}
        </div>
      </header>

      {!window.__OPENWORK_ELECTRON__ ? (
        <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">Flow approval is available in the desktop app.</p>
      ) : null}
      {error ? <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p> : null}
      {message ? <p className="rounded-md border border-border p-3 text-sm">{message}</p> : null}

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Waiting for approval</h2>
        {pending.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting.</p> : pending.map((approval) => (
          <div key={approval.id} className="rounded-lg border border-border p-4" data-flow-approval={approval.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{approval.summary}</div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">{approval.action} · {approval.stepId} · {approval.runId}</div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">payload {approval.payloadHash.slice(0, 16)}…</div>
              </div>
              <Button size="sm" disabled={!actor.trim() || busy === approval.id} onClick={() => void approve(approval)}>
                <Check className="size-3.5" /> Approve
              </Button>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Approved, ready to resume</h2>
        {approved.length === 0 ? <p className="text-sm text-muted-foreground">No approved runs are waiting to resume.</p> : approved.map((approval) => (
          <div key={approval.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
            <div>
              <div className="text-sm font-medium">{approval.summary}</div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">{approval.runId} · approved by {approval.approvedBy}</div>
            </div>
            <Button size="sm" disabled={busy === approval.id} onClick={() => void resume(approval)}>
              <RotateCcw className="size-3.5" /> Resume
            </Button>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Flows</h2>
        {flows.length === 0 ? <p className="text-sm text-muted-foreground">No frozen flows yet. Ask the agent to freeze one.</p> : (
          <div className="overflow-hidden rounded-lg border border-border">
            {flows.map((flow) => (
              <div key={`${flow.id}@${flow.version}`} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0">
                <div>
                  <div className="text-sm font-medium">{flow.name}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{flow.id} · v{flow.version} · {flow.pack ?? "no pack"}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="font-mono text-[11px] text-muted-foreground">{flow.frozenHash?.slice(0, 16)}…</div>
                  <Button size="sm" variant="outline" disabled={busy === flow.id} onClick={() => void run(flow)}>
                    Run
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Recent runs</h2>
        {runs.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : (
          <div className="overflow-hidden rounded-lg border border-border">
            {runs.map((run) => (
              <div key={run.runId} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0">
                <div>
                  <div className="font-mono text-xs">{run.runId}</div>
                  <div className="text-xs text-muted-foreground">{run.flowId} · v{run.flowVersion} · {new Date(run.finishedAt).toLocaleString()}</div>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">{run.runHash.slice(0, 16)}…</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
