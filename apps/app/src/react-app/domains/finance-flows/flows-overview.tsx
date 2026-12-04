/** @jsxImportSource react */
import { Check, ChevronRight, Lock } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

export function FlowsPageShell({ simple, children }: { simple: boolean; children: ReactNode }) {
  return (
    <div
      className={simple
        ? "mx-auto flex w-full max-w-3xl flex-col gap-y-8 px-6 py-8"
        : "mx-auto flex w-full max-w-6xl flex-col gap-y-6 px-6 py-8 sm:px-8"}
      data-finance-flows-page
      data-flows-shell={simple ? "simple" : "legacy"}
    >
      {children}
    </div>
  );
}

/**
 * The plain Flows page: what needs a person's attention, the flows they can run, and what ran lately.
 * Ids, hashes, step names and lineage are not shown here; they live under "Technical details" and "Advanced".
 */

export type OverviewApproval = { id: string; runId: string; stepId: string; action: string; summary: string; payloadHash: string; approvedBy?: string };
export type OverviewRun = { runId: string; flowId: string; flowVersion: number; finishedAt: string; runHash: string; status?: "ok" | "failed"; error?: string };
export type FlowInputKind = "text" | "file" | "folder" | "connection" | "date" | "select" | "month" | "output";

/** Whether a run can start without this input: optional ones, and the results folder, which the run creates. */
export function inputCanBeEmpty(slot: { required?: boolean; kind?: FlowInputKind }): boolean {
  return slot.required === false || slot.kind === "output";
}
export type OverviewFlow = {
  id: string;
  name: string;
  version: number;
  pack?: string;
  frozenHash?: string;
  inputSlots?: Array<{ name: string; label: string; description?: string; required?: boolean; kind?: FlowInputKind; options?: string[] }>;
  exceptions?: Array<{ rule: string; stepId: string; reason: string; approvedBy: string }>;
};

export function runStatusWord(run: Pick<OverviewRun, "status">): "Failed" | "Finished" {
  return run.status === "failed" ? "Failed" : "Finished";
}

/** "10 Nov, 16:42": the day and time, without the year or seconds a person does not need. */
export function shortWhen(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function baseName(path: string): string {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? path;
}

function TechnicalDetails({ children }: { children: ReactNode }) {
  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none list-none py-1 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mr-1 inline size-3 transition-transform group-open:rotate-90" />Technical details
      </summary>
      <div className="space-y-1 pb-1 pl-4 font-mono text-[11px]">{children}</div>
    </details>
  );
}

export function FlowsAttention(props: {
  pending: OverviewApproval[];
  approvedToResume: OverviewApproval[];
  failedRuns: OverviewRun[];
  flowName: (flowId: string) => string;
  canApprove: boolean;
  busy: string;
  onApprove: (approval: OverviewApproval) => void;
  onResume: (approval: OverviewApproval) => void;
  onOpenRun: (run: OverviewRun) => void;
}) {
  const { pending, approvedToResume, failedRuns } = props;
  if (pending.length + approvedToResume.length + failedRuns.length === 0) return null;
  return (
    <section className="space-y-1" data-flows-attention>
      <h2 className="text-sm font-medium">Needs your attention</h2>
      <div className="divide-y divide-border border-y border-border">
        {pending.map((approval) => (
          <div key={approval.id} className="py-3" data-flow-approval={approval.id}>
            <div className="flex min-h-8 items-center justify-between gap-3">
              <span className="text-sm">{approval.summary}</span>
              {props.canApprove ? (
                <Button size="sm" disabled={props.busy === approval.id} onClick={() => props.onApprove(approval)}><Check className="size-3.5" /> Approve</Button>
              ) : (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Only a reviewer or admin can approve"><Lock className="size-3.5" /> Needs a reviewer</span>
              )}
            </div>
            <TechnicalDetails>
              <div>{approval.action} on step {approval.stepId}</div>
              <div>Run {approval.runId}</div>
              <div>Payload {approval.payloadHash.slice(0, 16)}…</div>
            </TechnicalDetails>
          </div>
        ))}
        {approvedToResume.map((approval) => (
          <div key={approval.id} className="flex min-h-12 items-center justify-between gap-3 py-2" data-flow-approved={approval.id}>
            <span className="text-sm">{approval.summary}<span className="ml-2 text-xs text-muted-foreground">Approved{approval.approvedBy ? ` by ${approval.approvedBy}` : ""}</span></span>
            <Button size="sm" disabled={props.busy === approval.id} onClick={() => props.onResume(approval)}>Finish run</Button>
          </div>
        ))}
        {failedRuns.map((run) => (
          <button key={run.runId} type="button" className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left" onClick={() => props.onOpenRun(run)} data-flow-failed-run={run.runId}>
            <span className="text-sm">{props.flowName(run.flowId)} did not finish<span className="ml-2 text-xs text-destructive">{run.error ?? "The run failed."}</span></span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </section>
  );
}

export function FlowsList(props: {
  flows: OverviewFlow[];
  paths: Record<string, Record<string, string>>;
  busy: string;
  canChoose: boolean;
  onPathChange: (flowId: string, slot: string, path: string) => void;
  onChoose: (flowId: string, slot: string, kind?: FlowInputKind) => void;
  onRun: (flow: OverviewFlow) => void;
}) {
  return (
    <section className="space-y-1" data-flows-list>
      <h2 className="text-sm font-medium">Your flows</h2>
      {props.flows.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">No flows yet. Ask the assistant to build one from your files and it appears here.</p>
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {props.flows.map((flow) => {
            const paths = props.paths[flow.id] ?? {};
            const slots = flow.inputSlots ?? [];
            const missing = slots.filter((slot) => !inputCanBeEmpty(slot) && !paths[slot.name]?.trim());
            return (
              <div key={`${flow.id}@${flow.version}`} className="space-y-2 py-3" data-flow-id={flow.id}>
                <div className="flex min-h-8 items-center justify-between gap-3">
                  <span className="text-sm font-medium">{flow.name}</span>
                  <Button size="sm" variant="outline" disabled={Boolean(props.busy) || missing.length > 0} onClick={() => props.onRun(flow)}>Run</Button>
                </div>
                {slots.map((slot) => {
                  const value = paths[slot.name] ?? "";
                  // Slots saved before kinds existed are files: every input slot was a file then, and the button to choose
                  // one must not disappear from those flows. A text input is asked for with kind "text".
                  const kind = slot.kind ?? "file";
                  const label = `${slot.label}${slot.required === false && kind !== "output" ? " (optional)" : ""}`;
                  const onChange = (next: string) => props.onPathChange(flow.id, slot.name, next);
                  const control = kind === "select" ? (
                    <select id={`flow-${flow.id}-${slot.name}`} className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs" value={value} onChange={(event) => onChange(event.target.value)}>
                      <option value="">Choose</option>
                      {(slot.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      id={`flow-${flow.id}-${slot.name}`}
                      className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs"
                      type={kind === "date" ? "date" : kind === "month" ? "month" : "text"}
                      value={value}
                      title={value}
                      onChange={(event) => onChange(event.target.value)}
                      placeholder={kind === "output" ? "A new folder in Documents, YoraitoWork results" : kind === "folder" ? "Choose a folder" : kind === "connection" ? "Connection id" : kind === "date" || kind === "month" ? "" : kind === "text" ? "" : "Choose a file"}
                    />
                  );
                  return (
                    <div key={slot.name} className="flex items-center gap-2 text-xs">
                      <label className="w-48 shrink-0 break-words text-muted-foreground" htmlFor={`flow-${flow.id}-${slot.name}`} title={slot.label}>{label}</label>
                      {control}
                      {props.canChoose && (kind === "file" || kind === "folder" || kind === "output") ? <Button size="sm" variant="outline" disabled={Boolean(props.busy)} onClick={() => props.onChoose(flow.id, slot.name, kind === "output" ? "folder" : kind)}>{value ? `Change (${baseName(value)})` : kind === "file" ? "Choose file" : kind === "output" ? "Choose another folder" : "Choose folder"}</Button> : null}
                    </div>
                  );
                })}
                <TechnicalDetails>
                  <div>{flow.id} version {flow.version}{flow.pack ? ` in ${flow.pack}` : ""}</div>
                  {flow.frozenHash ? <div>Saved as {flow.frozenHash.slice(0, 16)}…</div> : null}
                  {flow.exceptions?.map((exception) => <div key={`${exception.rule}-${exception.stepId}`}>Exceptions: {exception.rule} on {exception.stepId}: {exception.reason} (approved by {exception.approvedBy})</div>)}
                </TechnicalDetails>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function FlowsRecentRuns(props: { runs: OverviewRun[]; flowName: (flowId: string) => string; onOpen: (run: OverviewRun) => void }) {
  if (props.runs.length === 0) return null;
  return (
    <section className="space-y-1" data-flows-recent>
      <h2 className="text-sm font-medium">Recent runs</h2>
      <div className="divide-y divide-border border-y border-border">
        {props.runs.slice(0, 8).map((run) => (
          <button key={run.runId} type="button" className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left hover:bg-muted/40" onClick={() => props.onOpen(run)} data-flow-run={run.runId}>
            <span className="text-sm">{props.flowName(run.flowId)}</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={run.status === "failed" ? "text-destructive" : undefined}>{runStatusWord(run)}</span>
              <span>{shortWhen(run.finishedAt)}</span>
              <ChevronRight className="size-3.5" />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
