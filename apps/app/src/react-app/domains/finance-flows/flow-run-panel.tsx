/** @jsxImportSource react */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronRight, RefreshCw, X, XCircle } from "lucide-react";

import { desktopBridge } from "@/app/lib/desktop";
import { Button } from "@/components/ui/button";
import type { FlowRunPanelTab } from "@/react-app/domains/session/panel/panel-tab-store";
import { openArtifactInPanel, financeArtifactTarget } from "./artifact-handoff";

type RunStep = {
  stepId: string;
  op: string;
  mode: "executed" | "cached";
  inputHash: string;
  outputHash: string;
  output?: unknown;
  startedAt: string;
  finishedAt: string;
};

type RunManifest = {
  runId: string;
  flowId: string;
  flowVersion: number;
  runHash: string;
  status?: "ok" | "failed" | "paused";
  error?: string;
  finishedAt?: string;
  inputShape?: Record<string, string[]>;
  steps?: RunStep[];
  outputs?: Record<string, unknown>;
  dataEvidence?: Array<{
    stepId: string;
    queryHash: string;
    rowLineage: { sourceRowCount: number; truncated: boolean };
    columnLineage: Array<{ result: string; sources: Array<{ table: string; column: string }> }>;
  }>;
};

/** One line on how much was recomputed: a reused result is trusted differently from a fresh one. */
export function stepSummary(steps: RunStep[]): string {
  const cached = steps.filter((step) => step.mode === "cached").length;
  return `${steps.length} step${steps.length === 1 ? "" : "s"}, ${cached} from cache`;
}

type Evidence = {
  run?: RunManifest | null;
  approvals?: Array<{ id: string; stepId: string; summary: string; status: string; approvedBy?: string }>;
  ledger?: unknown[];
  verified?: boolean;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function outputPaths(output: unknown): string[] {
  if (Array.isArray(output)) return output.filter((entry): entry is string => typeof entry === "string");
  if (output && typeof output === "object") {
    const record = output as { path?: unknown; screenshots?: unknown };
    return [record.path, ...(Array.isArray(record.screenshots) ? record.screenshots : [])]
      .filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
  }
  return [];
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function FlowRunPanel({ tab, onClose, sessionId, workspaceRoot }: {
  tab: FlowRunPanelTab;
  onClose: () => void;
  sessionId: string;
  workspaceRoot: string;
}) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setEvidence((await desktopBridge.financeFlowEvidence(tab.runId)) as Evidence);
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setLoading(false);
    }
  }, [tab.runId]);

  useEffect(() => { void load(); }, [load]);

  const run = evidence?.run ?? null;
  const approvals = evidence?.approvals ?? [];
  const outputs = Object.entries(run?.outputs ?? {});
  const lineage = run?.dataEvidence ?? [];
  const sourceSteps = (run?.steps ?? []).filter((step) => step.op.startsWith("source.") || step.op.startsWith("document."));

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-flow-run-panel={tab.runId}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{tab.label}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh run evidence" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close run" onClick={onClose}><X className="size-3.5" /></Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {error ? <p role="alert" className="rounded-md border border-destructive/40 p-3 text-xs text-destructive">{error}</p> : null}
        {loading && !run ? (
          <div className="space-y-3" aria-busy="true" aria-label="Run evidence is loading">
            <div className="h-4 w-2/3 rounded bg-muted" /><div className="h-4 w-1/2 rounded bg-muted" /><div className="h-24 w-full rounded bg-muted" />
          </div>
        ) : null}

        {run ? (
          <>
            <div className="flex items-start gap-3">
              {run.status === "failed" ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--yoraito-green-ink)]" />}
              <div className="min-w-0">
                <div className="text-sm font-medium">{run.flowId} <span className="text-muted-foreground">v{run.flowVersion}</span></div>
                {run.error ? <div className="mt-1 text-xs text-destructive">{run.error}</div> : null}
              </div>
            </div>

            <p className="text-xs text-muted-foreground" data-flow-step-summary>{stepSummary(run.steps ?? [])}{run.finishedAt ? ` · finished ${new Date(run.finishedAt).toLocaleString()}` : ""}</p>
            {evidence ? <p className="text-xs text-muted-foreground" data-flow-ledger-line>Ledger {evidence.verified ? "verified" : "not verified"} · {evidence.ledger?.length ?? 0} events</p> : null}

            <Section title="Inputs">
              {Object.keys(run.inputShape ?? {}).length === 0 ? <p className="text-xs text-muted-foreground">No recorded inputs.</p> : (
                <div className="space-y-1">
                  {Object.entries(run.inputShape ?? {}).map(([name, fields]) => (
                    <div key={name} className="text-xs"><span className="font-medium">{name}</span><span className="ml-2 font-mono text-xs text-muted-foreground">{fields.join(", ") || "empty"}</span></div>
                  ))}
                </div>
              )}
            </Section>

            {sourceSteps.length ? <Section title="Sources and documents">
              <div className="divide-y divide-border border-y border-border">
                {sourceSteps.map((step) => {
                  const output = step.output as { added?: unknown[]; changed?: unknown[]; skipped?: unknown[]; text?: string; label?: string; parts?: unknown[] } | undefined;
                  return <div key={step.stepId} className="py-2 text-xs">
                    <div className="font-medium">{step.stepId} <span className="font-mono text-xs text-muted-foreground">{step.op}</span></div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {output?.added ? `${output.added.length} added · ${output.changed?.length ?? 0} changed · ${output.skipped?.length ?? 0} skipped` : null}
                      {output?.label ? `classified as ${output.label}` : null}
                      {output?.parts ? `${output.parts.length} parts` : null}
                      {output?.text ? `${output.text.length} characters read` : null}
                    </div>
                  </div>;
                })}
              </div>
            </Section> : null}

            <Section title="Approvals">
              {approvals.length === 0 ? <p className="text-xs text-muted-foreground">No approvals recorded.</p> : (
                <div className="space-y-2">
                  {approvals.map((approval) => (
                    <div key={approval.id} className="rounded-md border border-border px-3 py-2 text-xs">
                      <div className="font-medium">{approval.summary}</div>
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">{approval.stepId} · {approval.status}{approval.approvedBy ? ` · ${approval.approvedBy}` : ""}</div>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Outputs">
              {outputs.length === 0 ? <p className="text-xs text-muted-foreground">No recorded outputs.</p> : (
                <div className="space-y-2">
                  {outputs.flatMap(([name, output]) => outputPaths(output).map((path, index) => {
                    const target = financeArtifactTarget(path, workspaceRoot);
                    return (
                      <div key={`${name}-${index}`} className="rounded-md border border-border px-3 py-2 text-xs">
                        <div className="font-medium">{name}{index > 0 ? ` ${index + 1}` : ""}</div>
                        <div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">{path}</div>
                        <div className="mt-1 flex gap-1">
                          {target ? <Button size="sm" variant="ghost" className="h-7" onClick={() => void openArtifactInPanel(sessionId, target)}>Open</Button> : null}
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => void desktopBridge.financeFlowRevealArtifact(path)}>Show in folder</Button>
                        </div>
                      </div>
                    );
                  }))}
                </div>
              )}
            </Section>

            <details className="group border-t border-border pt-4" data-flow-technical>
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground">
                <ChevronRight className="size-3 transition-transform group-open:rotate-90" />Technical details
              </summary>
              <div className="mt-3 space-y-4">
            <Section title="Run">
              <div className="space-y-1 font-mono text-xs text-muted-foreground">
                <div>Run {run.runId}</div>
                <div>Status {run.status ?? "ok"}</div>
                <div>Hash {run.runHash.slice(0, 24)}…</div>
                {run.finishedAt ? <div>Finished {new Date(run.finishedAt).toLocaleString()}</div> : null}
                <div>Ledger {evidence?.verified ? "verified" : "not verified"} · {evidence?.ledger?.length ?? 0} events</div>
              </div>
            </Section>

            <Section title="Steps">
              {(run.steps ?? []).length === 0 ? <p className="text-xs text-muted-foreground">No step receipts.</p> : (
                <div className="divide-y divide-border border-y border-border">
                  {(run.steps ?? []).map((step) => (
                    <div key={step.stepId} className="flex items-start justify-between gap-3 py-2 text-xs">
                      <span className="min-w-0"><span className="block font-medium">{step.stepId}</span><span className="font-mono text-xs text-muted-foreground">{step.op} · {step.mode}</span></span>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{step.outputHash.slice(0, 12)}…</span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {lineage.length ? (
              <Section title="Lineage">
                <div className="space-y-2">
                  {lineage.map((entry) => (
                    <div key={entry.stepId} className="rounded-md border border-border px-3 py-2 text-xs">
                      <div className="font-medium">{entry.stepId}</div>
                      <div className="font-mono text-xs text-muted-foreground">query {entry.queryHash.slice(0, 16)}… · source rows {entry.rowLineage.sourceRowCount}{entry.rowLineage.truncated ? " (truncated)" : ""}</div>
                      {entry.columnLineage.map((column) => (
                        <div key={column.result} className="font-mono text-xs"><span className="font-medium">{column.result}</span>{column.sources.length ? <span className="text-muted-foreground"> ← {column.sources.map((source) => `${source.table}.${source.column}`).join(", ")}</span> : null}</div>
                      ))}
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}

            <Section title="Evidence">
              {evidence ? <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(evidence, null, 2)}</pre> : null}
            </Section>
              </div>
            </details>
          </>
        ) : null}
      </div>
    </div>
  );
}
