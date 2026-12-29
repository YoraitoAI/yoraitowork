/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, RefreshCw, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { desktopBridge, pickDirectory, pickFile as pickNativeFile } from "@/app/lib/desktop";
import { financeWebAvailable, financeWebUpload } from "@/app/lib/finance-web-bridge";
import { getSidePanelSessionKey } from "@/react-app/domains/session/panel/side-panel-session";
import { usePanelTabStore } from "@/react-app/domains/session/panel/panel-tab-store";
import { useUiStateStore } from "@/react-app/shell/ui-state-store";
import { openArtifactInPanel, financeArtifactTarget } from "./artifact-handoff";
import { stepSummary } from "./flow-run-panel";
import { patchStepInput, removeMapping, setMapping } from "@/finance/flows/authoring";
import { browserDemoToFlow } from "@/finance/flows/browser";
import { connectorDefinitions } from "@/finance/connectors/credentials";
import { plainErrorMessage } from "@/finance/journal/form-model";
import { FlowsAttention, FlowsList, FlowsPageShell, FlowsRecentRuns, inputCanBeEmpty, shortWhen, type FlowInputKind } from "./flows-overview";
import { pastedPath, plainRunError, unsettledFailures } from "./run-words";
import { JournalSection } from "./journal-section";
import { PromptDialog, type PromptField } from "./prompt-dialog";
import { FolderPickerDialog } from "./folder-picker-dialog";

type FlowStep = {
  id: string;
  op: string;
  description?: string;
  needs?: string[];
  input: Record<string, unknown>;
  approval?: { action: string; summary: string };
};

type FlowSummary = {
  id: string;
  name: string;
  version: number;
  pack?: string;
  frozenHash?: string;
  inputSlots?: Array<{ name: string; label: string; description?: string; required?: boolean; kind?: FlowInputKind }>;
  steps?: FlowStep[];
};

type RunStep = {
  stepId: string;
  op: string;
  mode: "executed" | "cached";
  inputHash: string;
  outputHash: string;
  startedAt: string;
  finishedAt: string;
};

type RunSummary = {
  runId: string;
  flowId: string;
  flowVersion: number;
  finishedAt: string;
  runHash: string;
  steps?: RunStep[];
  outputs?: Record<string, unknown>;
  status?: "ok" | "failed";
  error?: string;
};

type ScheduleSummary = {
  id: string;
  flowId: string;
  intervalMinutes: number;
  enabled: boolean;
  lastRunAt?: string | null;
  lastStatus?: string | null;
  lastError?: string | null;
};

type DecisionTable = {
  id: string;
  name: string;
  version: number;
  decisions: Array<{ match: Record<string, unknown>; result?: Record<string, unknown>; label?: string; approvedBy?: string }>;
};

type BrowserDemoStep = {
  id: number;
  kind: "navigate" | "click" | "fill" | "select" | "key" | "extract" | "note";
  target?: { role?: string; name?: string; tag?: string };
  parameter?: string;
  field?: string;
  key?: string;
  explanation: string;
  revision?: number;
};

type BrowserDemo = {
  id: string;
  phase: "recording" | "paused" | "draft";
  tabId: string;
  steps: BrowserDemoStep[];
  notice?: string;
};

type BrowserTab = { id: string; origin: string };

type ClientSummary = { id: string; name: string; baseCurrency: string; active?: boolean };
type ClientList = { activeId: string; clients: ClientSummary[] };

type SnapshotSummary = {
  snapshotId: string;
  entity: string | null;
  period: string | null;
  createdAt: string;
  files: number;
  parquetTables: number;
};

type SnapshotDetail = {
  snapshotId: string;
  manifest: { files?: Array<{ name: string; sourceHash: string; bytes: number }> };
  parquet: Array<{ table: string; file: string; bytes: number }>;
};

type ConnectorStatus = {
  id: string;
  configured: boolean;
  values: Record<string, string | boolean>;
  secrets: Record<string, boolean>;
};

type CapabilitySummary = {
  id: string;
  label: string;
  kind: "operation" | "connector" | "source" | "document" | "runtime";
  group: string;
  description: string;
  canRead: boolean;
  canWrite: boolean;
  canSync: boolean;
  canOcr: boolean;
  approvalRequired: boolean;
  configured: boolean;
  localOnly: boolean;
};

type SourceSyncSummary = {
  connectionId: string;
  scopeId: string;
  cursor?: string;
  lastSyncAt?: string;
  status: "idle" | "running" | "ok" | "failed";
  error?: string;
  itemCount: number;
};

type SourceWatchSummary = {
  id: string;
  path: string;
  flowId: string;
  enabled: boolean;
  recursive: boolean;
  lastEventAt?: string | null;
  lastStatus?: string | null;
  lastError?: string | null;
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

/** What a person reads: Electron's "Error invoking remote method ..." wrapper is removed. */
function errorText(error: unknown): string {
  return plainErrorMessage(error);
}

/**
 * Why a draft from a local model could not be used, in words a person can act on. A small model often writes a flow that
 * does not hold together; the engine's own list of what is wrong is kept after the plain sentence.
 */
function localDraftProblem(error: unknown, baseUrl: string): string {
  const reason = plainErrorMessage(error);
  const validation = /failed validation:\s*(.*)$/s.exec(reason)?.[1];
  if (validation) {
    const details = validation.length > 320 ? `${validation.slice(0, 320).trimEnd()}…` : validation;
    return `The local model's draft could not be used, so it was discarded. Small local models often make mistakes on this. Try describing the steps more simply, use a larger model, or paste a flow into "Draft, review, or freeze a flow" below. What was wrong: ${details}`;
  }
  if (/ECONNREFUSED|fetch failed|did not respond|timeout|timed out|could not reach/i.test(reason)) {
    return `Could not reach the local model at ${baseUrl}. Check that Ollama is running (its status is under Ollama in Settings), then try again. (${reason})`;
  }
  return `The local model could not draft a flow. ${reason}`;
}

/** A JSON object (not an array, string or number), or null when the text is not one. */
function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
  } catch { return null; }
}

const clientFields: PromptField[] = [
  { name: "name", label: "Company name", placeholder: "Example Co", required: true },
  { name: "currency", label: "Currency", defaultValue: "USD", placeholder: "USD", required: true },
];

const decisionFields: PromptField[] = [
  { name: "match", label: "When an item matches", placeholder: '{"vendor":"Acme"}', multiline: true, required: true },
  { name: "result", label: "Use this result", placeholder: '{"category":"Rent"}', multiline: true },
];

function display(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

/** A path written the way this computer writes it: a Windows path with backslashes throughout, others unchanged. */
function displayPath(path: string): string {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.includes("\\") ? path.replace(/\//g, "\\") : path;
}

function ArtifactPathRow({ label, path, detail, sessionId, workspaceRoot, plain = false }: {
  label: string;
  path: string;
  detail?: string;
  sessionId?: string | null;
  workspaceRoot?: string;
  /** The plain page: the file's name, then its folder; the output's name and hash only as a tooltip. */
  plain?: boolean;
}) {
  const target = financeArtifactTarget(path, workspaceRoot);
  const shown = displayPath(path);
  const cut = Math.max(shown.lastIndexOf("\\"), shown.lastIndexOf("/"));
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 py-2 text-xs" data-flow-result-file={plain ? shown.slice(cut + 1) : undefined}>
      {plain ? (
        <span className="min-w-0" title={`${label}${detail ? ` · ${detail}` : ""}`}>
          <span className="block text-sm font-medium">{shown.slice(cut + 1)}</span>
          <span className="block break-all text-[11px] text-muted-foreground">{cut > 0 ? shown.slice(0, cut) : ""}</span>
        </span>
      ) : (
        <span className="min-w-0">
          <span className="block font-medium">{label}</span>
          <span className="block break-all font-mono text-[11px] text-muted-foreground">{path}{detail ? ` · ${detail}` : ""}</span>
        </span>
      )}
      <span className="flex shrink-0 items-center gap-1">
        {target ? <Button size="sm" variant="ghost" className="h-7" onClick={() => void openArtifactInPanel(sessionId, target)}>Open</Button> : null}
        <Button size="sm" variant="ghost" className="h-7" onClick={() => void desktopBridge.financeFlowRevealArtifact(path)}>{window.__OPENWORK_ELECTRON__ ? "Reveal" : "Download"}</Button>
      </span>
    </div>
  );
}

export function FinanceFlowsPage({ onClose, onAuthor, onOpenConnectors, captureSessions = [], onCaptureSession, simple = false, sessionId, workspaceRoot }: {
  /** Where connectors are set up. Given, the connector lists here become a link to it; not given, they stay here. */
  onOpenConnectors?: () => void;
  /** The plain page: what needs attention, the flows to run and recent runs; technical sections sit under Advanced. */
  simple?: boolean;
  sessionId?: string | null;
  workspaceRoot?: string;
  onClose?: () => void;
  onAuthor?: (prompt: string) => void;
  captureSessions?: Array<{ id: string; title: string }>;
  onCaptureSession?: (input: { sessionId: string; id: string; name: string; inputSlots?: unknown[]; bindings?: unknown[] }) => Promise<{ flow?: FlowSummary; errors?: string[]; capture?: { calls?: Array<{ operation?: string; tool: string; input: Record<string, unknown>; source?: { messageId: string } }>; unsupported?: Array<{ tool: string; reason: string }>; suggestions?: Array<{ slot: string; label: string; stepIndex: number; path: string; kind: string; sample: string }> } }>;
} = {}) {
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  // Runs that have finished. An approval whose run is finished has nothing left to resume.
  const [finishedRunIds, setFinishedRunIds] = useState<ReadonlySet<string>>(new Set());
  const [approvals, setApprovals] = useState<ApprovalSummary[]>([]);
  const [decisions, setDecisions] = useState<DecisionTable[]>([]);
  const [schedules, setSchedules] = useState<ScheduleSummary[]>([]);
  const [scheduleFlow, setScheduleFlow] = useState("");
  const [scheduleMinutes, setScheduleMinutes] = useState(60);
  const [scheduleInputs, setScheduleInputs] = useState("{}");
  const [flowPaths, setFlowPaths] = useState<Record<string, Record<string, string>>>({});
  const [selectedRun, setSelectedRun] = useState<RunSummary | null>(null);
  const [evidence, setEvidence] = useState<unknown>(null);
  const [actor, setActor] = useState("");
  const [actorRoles, setActorRoles] = useState<string[]>([]);
  const [actorLoaded, setActorLoaded] = useState(false);
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [activeClientId, setActiveClientId] = useState("");
  const [authorPrompt, setAuthorPrompt] = useState("");
  const [localPrompt, setLocalPrompt] = useState("");
  const [localBaseUrl, setLocalBaseUrl] = useState("http://127.0.0.1:11434");
  const [localModel, setLocalModel] = useState("qwen2.5:3b");
  const [captureSessionId, setCaptureSessionId] = useState("");
  const [captureName, setCaptureName] = useState("Captured finance flow");
  const [captureInputSlots, setCaptureInputSlots] = useState("[]");
  const [captureBindings, setCaptureBindings] = useState("[]");
  const [captureReview, setCaptureReview] = useState<{ calls?: Array<{ operation?: string; tool: string; input: Record<string, unknown>; source?: { messageId: string } }>; unsupported?: Array<{ tool: string; reason: string }>; suggestions?: Array<{ slot: string; label: string; stepIndex: number; path: string; kind: string; sample: string }> } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [draftResult, setDraftResult] = useState("");
  const [browserDemo, setBrowserDemo] = useState<BrowserDemo | null>(null);
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([]);
  const [browserName, setBrowserName] = useState("Browser workflow");
  const [browserBusy, setBrowserBusy] = useState("");
  const [connectors, setConnectors] = useState<ConnectorStatus[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [selectedSnapshot, setSelectedSnapshot] = useState<SnapshotDetail | null>(null);
  const [snapshotBusy, setSnapshotBusy] = useState("");
  const [connectorDrafts, setConnectorDrafts] = useState<Record<string, Record<string, string | boolean>>>({});
  const [connectorHealth, setConnectorHealth] = useState<Record<string, { ok: boolean; latencyMs: number; error?: string; code?: string }>>({});
  const [capabilities, setCapabilities] = useState<CapabilitySummary[]>([]);
  const [sourceStates, setSourceStates] = useState<SourceSyncSummary[]>([]);
  const [watches, setWatches] = useState<SourceWatchSummary[]>([]);
  const [watchPath, setWatchPath] = useState("");
  const [watchFlow, setWatchFlow] = useState("");
  const [busy, setBusy] = useState("");
  // Web version: a browser cannot hand the server a folder, so folders are picked from the server's own.
  const [folderPick, setFolderPick] = useState<{ title: string; onChoose: (path: string) => void } | null>(null);
  const [message, setMessage] = useState("");
  // The run that just finished stays offered as a button. It also opens by itself, but only for the click that started
  // it and only while this page is still showing (DESIGN S5 is about results nobody asked for).
  const [finishedRun, setFinishedRun] = useState<RunSummary | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [error, setError] = useState("");
  // Where the workbench runs: the desktop app's main process, or, in the web version, the server.
  const [workbench, setWorkbench] = useState<"desktop" | "web" | "none" | "checking">(() => (window.__OPENWORK_ELECTRON__ ? "desktop" : "checking"));
  useEffect(() => {
    if (workbench !== "checking") return;
    let cancelled = false;
    void financeWebAvailable().then((available) => { if (!cancelled) setWorkbench(available ? "web" : "none"); });
    return () => { cancelled = true; };
  }, [workbench]);
  const isWeb = workbench === "web";

  const load = useCallback(async () => {
    if (workbench !== "desktop" && workbench !== "web") return;
    setError("");
    try {
      const [nextFlows, nextDrafts, nextRuns, nextApprovals, nextDecisions, nextSchedules, identity, snapshotList, capabilityList, sourceList, watchList] = await Promise.all([
        desktopBridge.financeFlowList(),
        desktopBridge.financeFlowDrafts(),
        desktopBridge.financeFlowRuns(),
        desktopBridge.financeFlowApprovals(),
        desktopBridge.financeDecisionList(),
        desktopBridge.financeScheduleList(),
        desktopBridge.financeLocalActor(),
        desktopBridge.financeDataSnapshotList(),
        desktopBridge.financeCapabilityList(),
        desktopBridge.financeSourceList(),
        desktopBridge.financeSourceWatchList(),
      ]);
      const connectorList = await desktopBridge.financeConnectorList() as ConnectorStatus[];
      setConnectors(Array.isArray(connectorList) ? connectorList : []);
      const clientList = await desktopBridge.financeClientList() as ClientList;
      setClients(Array.isArray(clientList?.clients) ? clientList.clients : []);
      setActiveClientId(clientList?.activeId ?? "");
      setFlows(nextFlows as FlowSummary[]);
      setFinishedRunIds(new Set((nextRuns as RunSummary[]).filter((run) => run.status === "ok" || run.status === "failed").map((run) => run.runId)));
      setRuns((nextRuns as RunSummary[]).slice().sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, 30));
      setApprovals(nextApprovals as ApprovalSummary[]);
      setDecisions(nextDecisions as DecisionTable[]);
      setSchedules(nextSchedules as ScheduleSummary[]);
      setSnapshots(Array.isArray((snapshotList as { snapshots?: SnapshotSummary[] })?.snapshots) ? (snapshotList as { snapshots: SnapshotSummary[] }).snapshots : []);
      setCapabilities(Array.isArray(capabilityList) ? capabilityList as CapabilitySummary[] : []);
      setSourceStates(Array.isArray(sourceList) ? sourceList as SourceSyncSummary[] : []);
      setWatches(Array.isArray(watchList) ? watchList as SourceWatchSummary[] : []);
      const drafts = nextDrafts as FlowSummary[];
      if (drafts[0]) setDraftText((current) => current || JSON.stringify(drafts[0], null, 2));
      const identityValue = identity as { username: string; roles?: string[] };
      setActor((current) => current || identityValue.username);
      setActorRoles(identityValue.roles ?? []);
      setActorLoaded(true);
    } catch (nextError) { setError(errorText(nextError)); }
  }, [workbench]);

  useEffect(() => { void load(); }, [load]);

  const browserCommand = useCallback(async (command: Record<string, unknown>) => {
    const result = await desktopBridge.financeBrowserDemo(command) as { demonstration?: BrowserDemo | null; tabs?: BrowserTab[] };
    if (result?.demonstration !== undefined) setBrowserDemo(result.demonstration);
    if (result?.tabs) setBrowserTabs(result.tabs);
    return result;
  }, []);

  useEffect(() => {
    if (!window.__OPENWORK_ELECTRON__) return;
    void browserCommand({ action: "read" }).catch(() => undefined);
  }, [browserCommand]);

  useEffect(() => {
    if (!browserDemo || browserDemo.phase !== "recording") return;
    const timer = window.setInterval(() => { void browserCommand({ action: "read" }).catch(() => undefined); }, 1500);
    return () => window.clearInterval(timer);
  }, [browserCommand, browserDemo?.phase, browserDemo?.id]);

  const browserStep = async (action: Record<string, unknown>, busyKey = "browser") => {
    setBrowserBusy(busyKey); setError("");
    try { await browserCommand(action); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBrowserBusy(""); }
  };

  const editBrowserStep = async (step: BrowserDemoStep, patch: { explanation?: string; parameter?: string; field?: string }) => {
    if (!browserDemo || browserDemo.phase !== "draft") return;
    await browserStep({ action: "edit", stepId: step.id, expectedRevision: step.revision ?? 0, explanation: patch.explanation ?? step.explanation, ...(patch.parameter ? { parameter: patch.parameter } : {}), ...(patch.field ? { field: patch.field } : {}) }, `step-${step.id}`);
  };

  const createBrowserFlow = async () => {
    if (!browserDemo || browserDemo.phase !== "draft") return;
    setBrowserBusy("flow"); setError("");
    try {
      const id = `browser-${browserName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workflow"}`;
      const flow = browserDemoToFlow({ demo: browserDemo, id, name: browserName.trim() || "Browser workflow" });
      setDraftText(JSON.stringify(flow, null, 2));
      setDraftResult(`Browser flow draft created · ${flow.steps.length} step`);
      setMessage("Review the browser flow draft, then freeze it.");
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBrowserBusy(""); }
  };

  const captureSession = async () => {
    if (!onCaptureSession || !captureSessionId) return;
    setBusy("capture"); setError(""); setDraftResult("");
    try {
      const id = `captured-${captureName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "flow"}`;
      const result = await onCaptureSession({
        sessionId: captureSessionId, id, name: captureName.trim() || "Captured finance flow",
        inputSlots: JSON.parse(captureInputSlots) as unknown[], bindings: JSON.parse(captureBindings) as unknown[],
      });
      if (result.errors?.length) throw new Error(result.errors.join("\n"));
      if (!result.flow) throw new Error("The session produced no replayable flow.");
      setCaptureReview(result.capture ?? null);
      setDraftText(JSON.stringify(result.flow, null, 2));
      setDraftResult(`Captured ${result.flow.steps?.length ?? 0} steps · review and freeze`);
      setMessage("Captured the completed session. Review the steps and parameterize the inputs before freezing.");
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const draftLocally = async () => {
    setBusy("local-draft"); setError(""); setDraftResult("");
    setMessage("Asking the local model to draft the flow. This can take a minute or two.");
    try {
      const result = await desktopBridge.financeFlowLocalDraft({ description: localPrompt.trim(), baseUrl: localBaseUrl.trim(), model: localModel.trim(), timeoutMs: 180_000 }) as { flow?: FlowSummary };
      if (!result.flow) throw new Error("The local model returned no flow.");
      setDraftText(JSON.stringify(result.flow, null, 2));
      setDraftResult(`Local draft · ${result.flow.steps?.length ?? 0} steps`);
      setMessage("Local model draft created. Review it before freezing.");
    } catch (nextError) { setMessage(""); setError(localDraftProblem(nextError, localBaseUrl.trim())); }
    finally { setBusy(""); }
  };

  const draftFlow = useMemo(() => {
    try { return JSON.parse(draftText) as FlowSummary; } catch { return null; }
  }, [draftText]);

  const editDraft = (mutate: (flow: FlowSummary) => FlowSummary) => {
    if (!draftFlow) return;
    setDraftText(JSON.stringify(mutate(draftFlow), null, 2));
  };

  const parseDraft = () => {
    try { return JSON.parse(draftText) as unknown; }
    catch (nextError) { throw new Error(`Invalid flow JSON: ${errorText(nextError)}`); }
  };

  const draft = async () => {
    setBusy("draft"); setError(""); setDraftResult("");
    try {
      const result = await desktopBridge.financeFlowDraft(parseDraft()) as { ok?: boolean; errors?: string[]; hash?: string };
      setDraftResult(result.ok ? `Valid draft · ${result.hash}` : (result.errors ?? []).join("\n"));
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const freeze = async () => {
    setBusy("freeze"); setError(""); setDraftResult("");
    try {
      const result = await desktopBridge.financeFlowFreeze(parseDraft()) as { id?: string; version?: number; hash?: string };
      setDraftResult(`Frozen ${result.id} v${result.version} · ${result.hash}`);
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const setPath = (flowId: string, slot: string, path: string) => {
    setFlowPaths((current) => ({ ...current, [flowId]: { ...(current[flowId] ?? {}), [slot]: path } }));
  };

  // In the web version the file is on the person's computer, not the server's: upload it and use the server's copy.
  const uploadFor = async (flowId: string, slot: string, file: File) => {
    setBusy(`upload-${slot}`); setError("");
    try { setPath(flowId, slot, await financeWebUpload(file)); setMessage(`Uploaded ${file.name}.`); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const pickFile = (flowId: string, slot: string, file: File | null) => {
    if (!file) return;
    if (isWeb) { void uploadFor(flowId, slot, file); return; }
    const path = window.__OPENWORK_ELECTRON__?.fileSystem?.getPathForFile?.(file) ?? "";
    if (!path) { setError("Could not resolve the selected file path. Use the desktop app."); return; }
    setPath(flowId, slot, path);
  };

  // The system file dialog hands back a real path, so a person never types one.
  const chooseFile = async (flowId: string, slot: string, kind: FlowInputKind = "file") => {
    if (isWeb) {
      if (kind === "folder") { setFolderPick({ title: "Choose a folder", onChoose: (path) => setPath(flowId, slot, path) }); return; }
      const input = document.createElement("input");
      input.type = "file";
      input.onchange = () => { const file = input.files?.[0]; if (file) void uploadFor(flowId, slot, file); };
      input.click();
      return;
    }
    try {
      const picked = kind === "folder"
        ? await pickDirectory({ title: "Choose a folder" })
        : await pickNativeFile({ title: "Choose a file", multiple: false });
      const path = typeof picked === "string" ? picked : Array.isArray(picked) ? picked[0] : "";
      if (path) setPath(flowId, slot, path);
    } catch (nextError) { setError(errorText(nextError)); }
  };

  const chooseWatchFolder = async () => {
    if (isWeb) { setFolderPick({ title: "Choose a folder to watch", onChoose: setWatchPath }); return; }
    try {
      const picked = await pickDirectory({ title: "Choose a folder to watch" });
      const path = typeof picked === "string" ? picked : Array.isArray(picked) ? picked[0] : "";
      if (path) setWatchPath(path);
    } catch (nextError) { setError(errorText(nextError)); }
  };

  const saveWatch = async () => {
    if (!watchPath.trim() || !watchFlow.trim()) { setError("Choose a folder and a flow for the watcher."); return; }
    setBusy("watch");
    setError("");
    try {
      await desktopBridge.financeSourceWatchSave({
        id: `${watchFlow}-${Date.now()}`,
        path: watchPath.trim(),
        flowId: watchFlow.trim(),
        enabled: true,
        recursive: true,
        inputs: { sourcePath: watchPath.trim() },
      });
      setWatchPath("");
      setMessage("Folder watcher saved.");
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const deleteWatch = async (id: string) => {
    setBusy(`watch-${id}`);
    setError("");
    try { await desktopBridge.financeSourceWatchDelete(id); await load(); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const run = async (flow: FlowSummary) => {
    setBusy(flow.id); setMessage(""); setError(""); setFinishedRun(null);
    try {
      const isPath = (name: string) => ["file", "folder", "output"].includes((flow.inputSlots ?? []).find((slot) => slot.name === name)?.kind ?? "file");
      const inputs = Object.fromEntries(Object.entries(flowPaths[flow.id] ?? {}).map(([name, value]) => [name, isPath(name) ? pastedPath(value) : value]));
      const missing = (flow.inputSlots ?? []).filter((slot) => !inputCanBeEmpty(slot) && !inputs[slot.name]?.trim());
      if (missing.length) throw new Error(`Missing input: ${missing.map((slot) => slot.label).join(", ")}`);
      const result = await desktopBridge.financeFlowRunStored(flow.id, inputs) as { status?: string; manifest?: RunSummary | null; error?: string; paused?: { message?: string } };
      // A run can stop before it has a record to open (an unknown step, a missing approval store); its reason is only here.
      const reason = result.error ?? result.manifest?.error;
      if (result.status === "failed" && !result.manifest) throw new Error(`${flow.name} did not finish. ${reason ? plainRunError(reason) : ""}`.trim());
      setMessage(result.status === "ok" ? `${flow.name} completed.`
        : result.paused?.message ?? (result.status === "failed" ? `${flow.name} did not finish. ${reason ? plainRunError(reason) : ""}`.trim() : `${flow.name} is ${result.status ?? "unknown"}.`));
      if (result.manifest) { setFinishedRun(result.manifest); if (mounted.current) await openRun(result.manifest); }
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const inspectSnapshot = async (snapshotId: string) => {
    setSnapshotBusy(snapshotId); setError("");
    try { setSelectedSnapshot(await desktopBridge.financeDataSnapshotInspect(snapshotId) as SnapshotDetail); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setSnapshotBusy(""); }
  };

  const openRun = async (run: RunSummary) => {
    setError("");
    // A run opens in the right-hand panel, as a file or a page does. With no chat open (the app starts on the
    // new-task screen, and Flows opened from there has no session) the panel's own no-session tabs are used.
    try {
      const key = getSidePanelSessionKey(sessionId ?? null);
      usePanelTabStore.getState().openTab(key, {
        id: `flow-run:${run.runId}`,
        type: "flow-run",
        label: `${flowName(run.flowId)} run`,
        runId: run.runId,
        flowName: flowName(run.flowId),
        status: run.status,
      });
      useUiStateStore.getState().setSidePanelState(key, "panel");
      return;
    } catch {
      // The panel could not take the run: show it on this page instead, as before.
    }
    setSelectedRun(run); setEvidence(null);
    try { setEvidence(await desktopBridge.financeFlowEvidence(run.runId)); }
    catch (nextError) { setError(errorText(nextError)); }
  };

  // The desktop app has no window.prompt, so typed input is collected in a dialog.
  const [dialog, setDialog] = useState<{ kind: "client" } | { kind: "decision"; tableId: string } | null>(null);

  const recordDecision = (tableId: string) => setDialog({ kind: "decision", tableId });

  const submitDecision = async (tableId: string, values: Record<string, string>): Promise<string | void> => {
    const match = parseJsonObject(values.match ?? "");
    if (!match) return 'The match must be a JSON object, for example {"vendor":"Acme"}.';
    const result = parseJsonObject(values.result || "{}");
    if (!result) return 'The result must be a JSON object, for example {"category":"Rent"}.';
    setDialog(null);
    setBusy(tableId); setError("");
    try {
      await desktopBridge.financeDecisionRecord(tableId, { match, result, label: "stored" }, actor);
      setMessage(`Recorded decision in ${tableId}`);
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const switchClient = async (id: string) => {
    if (!id || id === activeClientId) return;
    setBusy("client"); setError(""); setMessage("");
    try {
      await desktopBridge.financeClientSetActive(id);
      setSelectedRun(null); setEvidence(null); setConnectorHealth({});
      await load();
      setMessage(`Switched to ${clients.find((client) => client.id === id)?.name ?? id}.`);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const createClient = () => setDialog({ kind: "client" });

  const submitClient = async (values: Record<string, string>): Promise<string | void> => {
    const name = (values.name ?? "").trim();
    const currency = (values.currency ?? "").trim().toUpperCase();
    if (!name) return "Company name is required.";
    if (!/^[A-Z]{3}$/.test(currency)) return "Currency must be a three-letter code, such as USD.";
    setDialog(null);
    setBusy("client"); setError(""); setMessage("");
    try {
      const created = await desktopBridge.financeClientCreate({ name, baseCurrency: currency }) as ClientSummary;
      await desktopBridge.financeClientSetActive(created.id);
      await load();
      setMessage(`Created and switched to ${created.name}.`);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const saveConnector = async (id: string) => {
    setBusy(`connector-${id}`); setError(""); setMessage("");
    try {
      await desktopBridge.financeConnectorSave(id, connectorDrafts[id] ?? {});
      setMessage(`${id} credentials saved in the operating-system credential store.`);
      setConnectorDrafts((current) => { const next = { ...current }; delete next[id]; return next; });
      const connectorList = await desktopBridge.financeConnectorList() as ConnectorStatus[];
      setConnectors(Array.isArray(connectorList) ? connectorList : []);
      const clientList = await desktopBridge.financeClientList() as ClientList;
      setClients(Array.isArray(clientList?.clients) ? clientList.clients : []);
      setActiveClientId(clientList?.activeId ?? "");
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const authorizeConnector = async (id: string) => {
    setBusy(`connector-${id}`); setError(""); setMessage("");
    try {
      await desktopBridge.financeConnectorOAuth(id);
      setMessage(`${id} connected with OAuth.`);
      setConnectors(await desktopBridge.financeConnectorList() as ConnectorStatus[]);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const checkConnector = async (id: string) => {
    setBusy(`connector-${id}`); setError(""); setMessage("");
    try {
      const result = await desktopBridge.financeConnectorHealth(id) as { ok: boolean; latencyMs: number; error?: string; code?: string };
      setConnectorHealth((current) => ({ ...current, [id]: result }));
      setMessage(result.ok ? `${id} is reachable (${result.latencyMs} ms).` : `${id} check failed: ${result.error ?? result.code ?? "unknown error"}`);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const deleteConnector = async (id: string) => {
    setBusy(`connector-${id}`); setError(""); setMessage("");
    try { await desktopBridge.financeConnectorDelete(id); setMessage(`${id} credentials removed.`); setConnectors(await desktopBridge.financeConnectorList() as ConnectorStatus[]); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const saveRoles = async (roles: string[]) => {
    setBusy("roles"); setError(""); setMessage("");
    try { const next = await desktopBridge.financeActorSaveRoles(roles) as { roles?: string[] }; setActorRoles(next.roles ?? roles); setMessage("Local roles saved."); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const saveSchedule = async () => {
    if (!scheduleFlow) return;
    setBusy("schedule"); setError("");
    try {
      await desktopBridge.financeScheduleSave({
        schemaVersion: 1,
        id: `schedule-${scheduleFlow}`,
        flowId: scheduleFlow,
        intervalMinutes: scheduleMinutes,
        inputs: JSON.parse(scheduleInputs) as Record<string, unknown>,
        enabled: true,
      });
      setMessage(`Scheduled ${scheduleFlow}`);
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const approve = async (approval: ApprovalSummary) => {
    setBusy(approval.id); setMessage(""); setError("");
    try { await desktopBridge.financeFlowApprove(approval.id, actor); setMessage(`Approved: ${approval.summary}.`); await load(); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const resume = async (approval: ApprovalSummary) => {
    setBusy(approval.id); setMessage(""); setError("");
    try {
      const result = await desktopBridge.financeFlowResume(approval.runId, approval.id) as { status?: string; paused?: { message?: string } };
      setMessage(result.status === "ok" ? `${approval.summary} finished.` : result.paused?.message ?? `${approval.summary} is ${result.status ?? "unknown"}.`);
      await load();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(""); }
  };

  const pending = approvals.filter((approval) => approval.status === "pending");
  // Approving a new version of a flow ("freeze:<flow>") starts no run, so there is none to finish.
  const approved = approvals.filter((approval) => approval.status === "approved" && !finishedRunIds.has(approval.runId) && !approval.runId.startsWith("freeze:"));
  const failedRuns = runs.filter((run) => run.status === "failed");

  const flowName = (flowId: string) => flows.find((flow) => flow.id === flowId)?.name ?? flowId;

  const sourcesAndCapabilities = (
    <>
      {onOpenConnectors ? (
      <section className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3" data-flow-connectors-link>
        <div>
          <h2 className="text-sm font-medium">Connectors</h2>
          <p className="text-xs text-muted-foreground">QuickBooks, Gusto, Tally, Business Central and the other connections, with how to set each one up, have their own page.</p>
        </div>
        <Button size="sm" variant="outline" onClick={onOpenConnectors}>Open Connectors</Button>
      </section>
      ) : (
      <section className="space-y-3" data-flow-capabilities>
        <h2 className="text-sm font-medium">Available here</h2>
        <p className="text-xs text-muted-foreground">What this computer and the configured connectors can do. Secrets are never shown.</p>
        <div className="divide-y divide-border border-y border-border">
          {capabilities.filter((capability) => capability.kind === "connector" || capability.kind === "source" || capability.canOcr).map((capability) => (
            <div key={capability.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs" data-capability={capability.id}>
              <span><span className="font-medium">{capability.label}</span><span className="ml-2 font-mono text-[11px] text-muted-foreground">{capability.id}</span></span>
              <span className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                {capability.configured ? "configured" : "not configured"}
                {capability.canWrite ? <span className="text-warning">write{capability.approvalRequired ? " · approval" : ""}</span> : null}
                {capability.canSync ? "sync" : null}
                {capability.canOcr ? "OCR" : null}
                {capability.localOnly ? "local" : "network"}
              </span>
            </div>
          ))}
        </div>
      </section>
      )}

      <section className="space-y-3" data-flow-sources>
        <h2 className="text-sm font-medium">Watched folders</h2>
        <p className="text-xs text-muted-foreground">When a matching file changes, the chosen flow runs with the source path and file name. The watcher runs while the app is open.</p>
        <div className="grid gap-2 border-y border-border py-3 md:grid-cols-[1fr_1fr_auto_auto]">
          <input aria-label="Folder to watch" className="h-8 min-w-0 rounded border border-border bg-background px-2 font-mono text-[11px]" value={watchPath} onChange={(event) => setWatchPath(event.target.value)} placeholder="Folder path" />
          <select aria-label="Flow to run for source changes" className="h-8 rounded border border-border bg-background px-2 text-xs" value={watchFlow} onChange={(event) => setWatchFlow(event.target.value)}>
            <option value="">Choose flow</option>
            {flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
          </select>
          <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void chooseWatchFolder()}>Choose</Button>
          <Button size="sm" disabled={Boolean(busy)} onClick={() => void saveWatch()}>Watch</Button>
        </div>
        {watches.length === 0 ? <p className="text-sm text-muted-foreground">No folder watchers.</p> : (
          <div className="divide-y divide-border border-y border-border">
            {watches.map((watch) => (
              <div key={watch.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs" data-source-watch={watch.id}>
                <span className="min-w-0"><span className="block font-mono text-[11px]">{watch.path}</span><span className="text-muted-foreground">{watch.flowId}{watch.lastEventAt ? ` · ${new Date(watch.lastEventAt).toLocaleString()}` : " · not triggered yet"}{watch.lastError ? <span className="text-destructive"> · {watch.lastError}</span> : null}</span></span>
                <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void deleteWatch(watch.id)}>Remove</Button>
              </div>
            ))}
          </div>
        )}
        {sourceStates.length ? <div className="space-y-2"><h3 className="text-xs font-medium text-muted-foreground">Synced sources</h3>{sourceStates.map((source) => <div key={`${source.connectionId}:${source.scopeId}`} className="text-xs"><span className="font-mono text-[11px]">{source.connectionId} · {source.scopeId}</span><span className="ml-2 text-muted-foreground">{source.itemCount} items · {source.lastSyncAt ? new Date(source.lastSyncAt).toLocaleString() : "never"}{source.error ? <span className="text-destructive"> · {source.error}</span> : null}</span></div>)}</div> : null}
      </section>
    </>
  );

  const advancedTop = (
    <>
        <details className="border-y border-border py-4" data-local-access>
          <summary className="cursor-pointer text-sm font-medium">Local access and roles</summary>
          <p className="mt-2 text-xs text-muted-foreground">The local operating-system account is the authenticated actor. Approvals require the reviewer or admin role and are signed with an OS-protected key.</p>
          <div className="mt-3 flex flex-wrap gap-4">
            {["admin", "preparer", "reviewer", "auditor"].map((role) => <label key={role} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={actorRoles.includes(role)} disabled={Boolean(busy)} onChange={(event) => setActorRoles((current) => event.target.checked ? [...new Set([...current, role])] : current.filter((entry) => entry !== role))} />{role}</label>)}
            <Button size="sm" disabled={Boolean(busy)} onClick={() => void saveRoles(actorRoles)}>Save roles</Button>
          </div>
        </details>

        {onCaptureSession ? (
          <section className="border-y border-border py-4" data-flow-capture>
            <h2 className="text-sm font-medium">Capture a completed session</h2>
            <p className="mt-1 text-xs text-muted-foreground">Turn supported completed tool calls from a conversation into a flow draft. Unsupported tools block capture instead of being silently skipped.</p>
            <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
              <select aria-label="Session to capture" className="h-8 rounded border border-border bg-background px-2 text-xs" value={captureSessionId} onChange={(event) => setCaptureSessionId(event.target.value)}>
                <option value="">Choose session</option>
                {captureSessions.map((session) => <option key={session.id} value={session.id}>{session.title || session.id}</option>)}
              </select>
              <input aria-label="Captured flow name" className="h-8 rounded border border-border bg-background px-2 text-xs" value={captureName} onChange={(event) => setCaptureName(event.target.value)} />
              <Button size="sm" disabled={!captureSessionId || Boolean(busy)} onClick={() => void captureSession()}>Capture as flow</Button>
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Input slots JSON</span><textarea className="min-h-20 w-full rounded border border-border bg-background p-2 font-mono text-[11px]" value={captureInputSlots} onChange={(event) => setCaptureInputSlots(event.target.value)} /></label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">Bindings JSON</span><textarea className="min-h-20 w-full rounded border border-border bg-background p-2 font-mono text-[11px]" value={captureBindings} onChange={(event) => setCaptureBindings(event.target.value)} /></label>
            </div>
            {captureReview ? <div className="mt-3 space-y-2" data-capture-review>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{captureReview.calls?.length ?? 0} captured steps · {captureReview.unsupported?.length ?? 0} unsupported</span>{(captureReview.suggestions?.length ?? 0) > 0 ? <Button size="sm" variant="outline" onClick={() => { setCaptureInputSlots(JSON.stringify(captureReview.suggestions!.map((suggestion) => ({ name: suggestion.slot, label: suggestion.label, required: true })), null, 2)); setCaptureBindings(JSON.stringify(captureReview.suggestions!.map((suggestion) => ({ slot: suggestion.slot, stepId: `step_${suggestion.stepIndex + 1}`, path: suggestion.path })), null, 2)); }}>Use suggested inputs</Button> : null}</div>
              {(captureReview.suggestions ?? []).map((suggestion) => <div key={suggestion.slot} className="border-b border-border py-1 text-[11px]"><span className="font-mono">{suggestion.slot}</span> ← <span className="font-mono">{suggestion.path}</span> · {suggestion.kind} · <span className="text-muted-foreground">{suggestion.sample}</span></div>)}
              {(captureReview.calls ?? []).map((call, index) => <div key={`${call.tool}-${index}`} className="border-b border-border py-1 font-mono text-[11px]"><span className="font-semibold">{index + 1}. {call.operation ?? call.tool}</span><pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap">{JSON.stringify(call.input, null, 2)}</pre></div>)}
              {(captureReview.unsupported ?? []).map((call) => <div key={call.tool} className="text-xs text-destructive">{call.tool}: {call.reason}</div>)}
            </div> : null}
          </section>
        ) : null}

        <section className="border-y border-border py-4" data-flow-local-author>
          <h2 className="text-sm font-medium">Draft with a local model</h2>
          <p className="mt-1 text-xs text-muted-foreground">Use an OpenAI-compatible local endpoint without sending finance data to a cloud model. The draft is validated before it appears above.</p>
          <textarea className="mt-3 min-h-20 w-full rounded border border-border bg-background px-2 py-1 text-sm" value={localPrompt} onChange={(event) => setLocalPrompt(event.target.value)} placeholder="Read the orders file, map the columns, deduplicate order IDs, and write a revenue workbook" />
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <input aria-label="Local model URL" className="h-8 rounded border border-border bg-background px-2 font-mono text-[11px]" value={localBaseUrl} onChange={(event) => setLocalBaseUrl(event.target.value)} />
            <input aria-label="Local model name" className="h-8 rounded border border-border bg-background px-2 font-mono text-[11px]" value={localModel} onChange={(event) => setLocalModel(event.target.value)} />
          </div>
          <Button className="mt-2" size="sm" disabled={!localPrompt.trim() || Boolean(busy)} onClick={() => void draftLocally()}>Draft locally</Button>
        </section>

        {onAuthor ? (
          <section className="border-y border-border py-4" data-flow-author>
            <h2 className="text-sm font-medium">Draft with the agent</h2>
            <p className="mt-1 text-xs text-muted-foreground">Describe the process in plain English. The agent will ask for files and draft the flow in chat.</p>
            <div className="mt-3 flex gap-2">
              <input className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-2 text-sm" value={authorPrompt} onChange={(event) => setAuthorPrompt(event.target.value)} placeholder="Reconcile the bank account, classify exceptions, and prepare the journal for review" />
              <Button size="sm" disabled={!authorPrompt.trim()} onClick={() => onAuthor(authorPrompt.trim())}>Open chat</Button>
            </div>
          </section>
        ) : null}

        <details className="border-y border-border py-4" data-browser-demonstration>
          <summary className="cursor-pointer text-sm font-medium">Record or convert a browser task</summary>
          <p className="mt-2 text-xs text-muted-foreground">Choose a browser tab, perform the task once, select the values to extract, then create a replayable flow. Entered values and navigation addresses are never stored in the demonstration.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "tabs" })}>Find browser tabs</Button>
            {browserTabs.map((tab) => <Button key={tab.id} size="sm" variant="outline" disabled={Boolean(browserBusy) || Boolean(browserDemo)} onClick={() => void browserStep({ action: "start", tabId: tab.id })}>Start in {tab.origin}</Button>)}
          </div>
          {browserDemo ? (
            <div className="mt-4 space-y-3" data-browser-demo-phase={browserDemo.phase}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded bg-muted px-2 py-1 font-mono">{browserDemo.phase}</span>
                <span className="font-mono text-muted-foreground">{browserDemo.id}</span>
                {browserDemo.phase === "recording" ? <Button size="sm" variant="outline" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "pause" })}>Pause</Button> : null}
                {browserDemo.phase === "paused" ? <Button size="sm" variant="outline" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "resume" })}>Resume</Button> : null}
                {browserDemo.phase === "recording" ? <Button size="sm" variant="outline" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "pick" })}>Select information</Button> : null}
                {browserDemo.phase !== "draft" ? <Button size="sm" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "finish" })}>Finish recording</Button> : null}
                <Button size="sm" variant="ghost" disabled={Boolean(browserBusy)} onClick={() => void browserStep({ action: "discard" })}>Discard</Button>
              </div>
              {browserDemo.notice ? <p className="text-xs text-warning">{browserDemo.notice}</p> : null}
              <ol className="space-y-2">
                {browserDemo.steps.map((step) => (
                  <li key={step.id} className="border-b border-border py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span><span className="font-mono text-muted-foreground">{step.id}</span> <span className="font-medium">{step.kind}</span> {step.target?.role ? <span className="ml-1 font-mono text-muted-foreground">{step.target.role}</span> : null} {step.target?.name ? <span className="ml-1">{step.target.name}</span> : null}</span>
                      {browserDemo.phase === "draft" && (step.kind === "fill" || step.kind === "select") ? <input aria-label={`Parameter for step ${step.id}`} className="h-7 w-40 rounded border border-border bg-background px-2 font-mono text-[11px]" defaultValue={step.parameter ?? ""} placeholder="parameter" onBlur={(event) => { if (event.target.value.trim()) void editBrowserStep(step, { parameter: event.target.value.trim() }); }} /> : null}
                      {browserDemo.phase === "draft" && step.kind === "extract" ? <input aria-label={`Field for step ${step.id}`} className="h-7 w-40 rounded border border-border bg-background px-2 font-mono text-[11px]" defaultValue={step.field ?? ""} placeholder="field" onBlur={(event) => { if (event.target.value.trim()) void editBrowserStep(step, { field: event.target.value.trim() }); }} /> : null}
                    </div>
                    {browserDemo.phase === "draft" ? <input aria-label={`Explanation for step ${step.id}`} className="mt-1 h-7 w-full rounded border border-border bg-background px-2 text-[11px]" defaultValue={step.explanation} placeholder="Explain what this step does" onBlur={(event) => void editBrowserStep(step, { explanation: event.target.value })} /> : null}
                    {step.explanation && browserDemo.phase !== "draft" ? <div className="mt-1 text-muted-foreground">{step.explanation}</div> : null}
                  </li>
                ))}
              </ol>
              {browserDemo.phase === "draft" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input aria-label="Browser flow name" className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-2 text-sm" value={browserName} onChange={(event) => setBrowserName(event.target.value)} />
                  <Button size="sm" disabled={!browserName.trim() || Boolean(browserBusy)} onClick={() => void createBrowserFlow()}>Create flow draft</Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </details>

        <details className="border-y border-border py-4" data-flow-draft>
          <summary className="cursor-pointer text-sm font-medium">Draft, review, or freeze a flow</summary>
          <p className="mt-2 text-xs text-muted-foreground">Paste the flow JSON the agent drafted in chat. Validate the steps, checks, and approval gates before freezing.</p>
          <textarea className="mt-3 min-h-40 w-full rounded-md border border-border bg-background p-3 font-mono text-xs" value={draftText} onChange={(event) => setDraftText(event.target.value)} placeholder='{"schemaVersion":1,"id":"...","name":"...","version":1,"createdAt":"...","inputSlots":[],"steps":[]}' />
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={!draftText.trim() || Boolean(busy)} onClick={() => void draft()}>Validate draft</Button>
            <Button size="sm" disabled={!draftText.trim() || Boolean(busy)} onClick={() => void freeze()}>Freeze</Button>
            {draftResult ? <span className="font-mono text-[11px] text-muted-foreground">{draftResult}</span> : null}
          </div>
          {draftFlow ? (
            <div className="mt-4 space-y-3" data-flow-draft-preview>
              <div className="text-xs text-muted-foreground">{draftFlow.name} · v{draftFlow.version} · {draftFlow.inputSlots?.length ?? 0} inputs · {draftFlow.steps?.length ?? 0} steps</div>
              <div className="grid gap-2 md:grid-cols-2">
                {(draftFlow.inputSlots ?? []).map((slot) => <div key={slot.name} className="border-b border-border py-2 text-xs"><span className="font-medium">{slot.label}</span><span className="ml-2 font-mono text-muted-foreground">{slot.name}</span></div>)}
              </div>
              <ol className="space-y-2">
                {(draftFlow.steps ?? []).map((step) => (
                  <li key={step.id} className="border-b border-border py-2">
                    <div className="flex items-center justify-between gap-3 text-sm"><span>{step.description ?? step.op}</span><span className="font-mono text-[11px] text-muted-foreground">{step.id}</span></div>
                    <div className="mt-1 font-mono text-[11px] text-muted-foreground">{step.op}{step.needs?.length ? ` · after ${step.needs.join(", ")}` : ""}{step.approval ? ` · approval: ${step.approval.summary}` : ""}</div>
                    <details className="mt-1"><summary className="cursor-pointer text-[11px] text-muted-foreground">Parameters</summary><pre className="mt-1 max-h-40 overflow-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(step.input, null, 2)}</pre></details>
                    {step.op === "table.map" && step.input.mapping && typeof step.input.mapping === "object" ? (
                      <details className="mt-1" open><summary className="cursor-pointer text-[11px] text-muted-foreground">Column mapping</summary>
                        <div className="mt-1 space-y-1">
                          {Object.entries(step.input.mapping as Record<string, unknown>).map(([source, semantic]) => (
                            <div key={source} className="flex items-center gap-2 text-[11px]">
                              <span className="w-1/2 truncate font-mono">{source}</span>
                              <input className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2" value={String(semantic)} onChange={(event) => editDraft((current) => setMapping(current as never, step.id, source, event.target.value) as FlowSummary)} />
                              <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => editDraft((current) => removeMapping(current as never, step.id, source) as FlowSummary)}>Remove</button>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                    {typeof step.input.sql === "string" ? <details className="mt-1"><summary className="cursor-pointer text-[11px] text-muted-foreground">SQL</summary><pre className="mt-1 overflow-auto rounded bg-muted p-2 text-[11px]">{step.input.sql}</pre></details> : null}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </details>

        {onOpenConnectors ? null : <details className="border-y border-border py-4" data-finance-connectors>
          <summary className="cursor-pointer text-sm font-medium">Connectors and credentials</summary>
          <p className="mt-2 text-xs text-muted-foreground">Credentials are encrypted with operating-system secure storage. Secret values are never returned to this page or sent to the model.</p>
          <div className="mt-3 space-y-3">
            {connectorDefinitions.map((definition) => {
              const status = connectors.find((entry) => entry.id === definition.id);
              const draft = connectorDrafts[definition.id] ?? {};
              return (
                <details key={definition.id} className="border-b border-border py-3" data-connector={definition.id}>
                  <summary className="cursor-pointer text-sm"><span className="font-medium">{definition.label}</span><span className="ml-2 text-xs text-muted-foreground">{status?.configured ? "configured" : "not configured"}</span></summary>
                  <p className="mt-1 text-xs text-muted-foreground">{definition.description}</p>
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    {definition.fields.map((field) => {
                      const saved = status?.values[field.key];
                      const secretSaved = status?.secrets[field.key];
                      if (field.kind === "boolean") return <label key={field.key} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={Boolean(draft[field.key] ?? saved)} onChange={(event) => setConnectorDrafts((current) => ({ ...current, [definition.id]: { ...(current[definition.id] ?? {}), [field.key]: event.target.checked } }))} />{field.label}</label>;
                      if (field.kind === "select") return <label key={field.key} className="space-y-1 text-xs"><span className="text-muted-foreground">{field.label}</span><select className="h-8 w-full rounded border border-border bg-background px-2 text-xs" value={String(draft[field.key] ?? saved ?? field.options?.[0] ?? "")} onChange={(event) => setConnectorDrafts((current) => ({ ...current, [definition.id]: { ...(current[definition.id] ?? {}), [field.key]: event.target.value } }))}>{field.options?.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>;
                      return <label key={field.key} className="space-y-1 text-xs"><span className="text-muted-foreground">{field.label}</span><input className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-[11px]" type={field.kind === "secret" ? "password" : "text"} value={String(draft[field.key] ?? (field.kind === "secret" ? "" : saved ?? ""))} placeholder={field.kind === "secret" && secretSaved ? "Saved; enter to replace" : field.placeholder ?? ""} onChange={(event) => setConnectorDrafts((current) => ({ ...current, [definition.id]: { ...(current[definition.id] ?? {}), [field.key]: event.target.value } }))} /></label>;
                    })}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => void saveConnector(definition.id)}>Save</Button>
                    {["quickbooks", "gusto", "google", "microsoft"].includes(definition.id) ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void authorizeConnector(definition.id)}>Connect with browser</Button> : null}
                    {status?.configured ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void checkConnector(definition.id)}>Check</Button> : null}
                    {status?.configured ? <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void deleteConnector(definition.id)}>Remove</Button> : null}
                    {connectorHealth[definition.id] ? <span className={connectorHealth[definition.id]!.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{connectorHealth[definition.id]!.ok ? `Reachable · ${connectorHealth[definition.id]!.latencyMs} ms` : connectorHealth[definition.id]!.error ?? connectorHealth[definition.id]!.code}</span> : null}
                  </div>
                </details>
              );
            })}
          </div>
        </details>}

        <section className="space-y-3" data-flow-snapshots>
          <h2 className="text-sm font-medium">Snapshots</h2>
          {snapshots.length === 0 ? <p className="text-sm text-muted-foreground">No immutable snapshots yet. Snapshot a source file before querying it.</p> : snapshots.map((snapshot) => (
            <div key={snapshot.snapshotId} className="border-y border-border py-3" data-snapshot={snapshot.snapshotId}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><div className="font-mono text-xs">{snapshot.snapshotId}</div><div className="text-xs text-muted-foreground">{snapshot.entity ?? "No entity"}{snapshot.period ? ` · ${snapshot.period}` : ""} · {snapshot.files} source files · {snapshot.parquetTables} Parquet tables</div></div>
                <Button size="sm" variant="outline" disabled={snapshotBusy === snapshot.snapshotId} onClick={() => void inspectSnapshot(snapshot.snapshotId)}>Inspect</Button>
              </div>
              {selectedSnapshot?.snapshotId === snapshot.snapshotId ? <div className="mt-2 space-y-2 border-y border-border bg-muted/20 py-2 text-[11px]" data-snapshot-detail>
                <div className="space-y-1">{(selectedSnapshot.manifest.files ?? []).map((file) => <div key={file.name} className="flex flex-wrap justify-between gap-2 font-mono"><span>{file.name}</span><span className="text-muted-foreground">{file.bytes} bytes · {file.sourceHash.slice(0, 16)}…</span></div>)}</div>
                {selectedSnapshot.parquet.length === 0 ? <p className="text-muted-foreground">No Parquet tables yet.</p> : <div className="flex flex-wrap gap-2">{selectedSnapshot.parquet.map((table) => <span key={table.table} className="rounded bg-background px-2 py-1 font-mono">{table.table} · {table.file} · {table.bytes} bytes</span>)}</div>}
              </div> : null}
            </div>
          ))}
        </section>
    </>
  );

  const approvalQueues = (
    <>
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Waiting for approval</h2>
          {pending.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting.</p> : pending.map((approval) => (
            <div key={approval.id} className="border-y border-border py-4" data-flow-approval={approval.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{approval.summary}</div>
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground">{approval.action} · {approval.stepId} · {approval.runId}</div>
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground">payload {approval.payloadHash.slice(0, 16)}…</div>
                </div>
                <Button size="sm" disabled={!actor.trim() || (!actorRoles.includes("reviewer") && !actorRoles.includes("admin")) || busy === approval.id} onClick={() => void approve(approval)}><Check className="size-3.5" /> Approve</Button>
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-3" data-flow-exceptions>
          <h2 className="text-sm font-medium">Exceptions</h2>
          {failedRuns.length === 0 ? <p className="text-sm text-muted-foreground">No failed runs.</p> : failedRuns.map((run) => (
            <button key={run.runId} type="button" className="flex w-full items-start justify-between gap-3 border-y border-destructive/40 py-3 text-left" onClick={() => void openRun(run)}>
              <span><span className="block font-mono text-xs">{run.runId}</span><span className="text-xs text-destructive">{run.error ?? "Flow run failed."}</span></span>
              <ChevronRight className="size-3.5 text-muted-foreground" />
            </button>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium">Approved, ready to resume</h2>
          {approved.length === 0 ? <p className="text-sm text-muted-foreground">No approved runs are waiting to resume.</p> : approved.map((approval) => (
            <div key={approval.id} className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4">
              <div><div className="text-sm font-medium">{approval.summary}</div><div className="mt-1 font-mono text-[11px] text-muted-foreground">{approval.runId} · approved by {approval.approvedBy}</div></div>
              <Button size="sm" disabled={busy === approval.id} onClick={() => void resume(approval)}><RotateCcw className="size-3.5" /> Resume</Button>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium">Frozen flows</h2>
          {flows.length === 0 ? <p className="text-sm text-muted-foreground">No frozen flows yet. Draft one above or ask the agent to freeze one.</p> : flows.map((flow) => {
            const paths = flowPaths[flow.id] ?? {};
            const missing = (flow.inputSlots ?? []).filter((slot) => !inputCanBeEmpty(slot) && !paths[slot.name]?.trim());
            return (
              <div key={`${flow.id}@${flow.version}`} className="border-y border-border py-4" data-flow-id={flow.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><div className="text-sm font-medium">{flow.name}</div><div className="font-mono text-[11px] text-muted-foreground">{flow.id} · v{flow.version} · {flow.pack ?? "no pack"} · {flow.frozenHash?.slice(0, 16)}…</div></div>
                  <Button size="sm" variant="outline" disabled={Boolean(busy) || missing.length > 0} onClick={() => void run(flow)}>Run</Button>
                </div>
                {(flow.inputSlots ?? []).length > 0 ? (
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {(flow.inputSlots ?? []).map((slot) => (
                      <label key={slot.name} className="space-y-1 text-xs">
                        <span className="text-muted-foreground">{slot.label}{slot.required === false ? " (optional)" : ""}</span>
                        <input className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-[11px]" value={paths[slot.name] ?? ""} onChange={(event) => setPath(flow.id, slot.name, event.target.value)} placeholder="/path/to/input" />
                        <input type="file" className="w-full text-[11px]" onChange={(event) => pickFile(flow.id, slot.name, event.target.files?.[0] ?? null)} />
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </section>
    </>
  );

  const schedulesAndDecisions = (
    <>
        <section className="space-y-3" data-flow-schedules>
          <h2 className="text-sm font-medium">Schedules</h2>
          <div className="grid gap-2 border-y border-border py-3 md:grid-cols-4">
            <select className="h-8 rounded border border-border bg-background px-2 text-xs" value={scheduleFlow} onChange={(event) => setScheduleFlow(event.target.value)}>
              <option value="">Choose flow</option>
              {flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
            </select>
            <input className="h-8 rounded border border-border bg-background px-2 text-xs" type="number" min={1} value={scheduleMinutes} onChange={(event) => setScheduleMinutes(Number(event.target.value))} />
            <input className="h-8 rounded border border-border bg-background px-2 font-mono text-[11px]" value={scheduleInputs} onChange={(event) => setScheduleInputs(event.target.value)} />
            <Button size="sm" disabled={!scheduleFlow || Boolean(busy)} onClick={() => void saveSchedule()}>Schedule</Button>
          </div>
          {schedules.length === 0 ? <p className="text-sm text-muted-foreground">No schedules.</p> : schedules.map((schedule) => (
            <div key={schedule.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-xs">
              <span><span className="font-medium">{schedule.flowId}</span><span className="ml-2 font-mono text-muted-foreground">every {schedule.intervalMinutes}m · {schedule.enabled ? "enabled" : "disabled"}{schedule.lastStatus ? ` · ${schedule.lastStatus}` : ""}</span></span>
              <span className="flex items-center gap-2">{schedule.lastError ? <span className="text-destructive">{schedule.lastError}</span> : null}<Button size="sm" variant="ghost" onClick={() => void desktopBridge.financeScheduleRunDue()}>Run due</Button><Button size="sm" variant="ghost" onClick={() => void desktopBridge.financeScheduleDelete(schedule.id).then(load)}>Delete</Button></span>
            </div>
          ))}
        </section>

        <section className="space-y-3" data-flow-decisions>
          <h2 className="text-sm font-medium">Decision tables</h2>
          {decisions.length === 0 ? <p className="text-sm text-muted-foreground">No stored decisions yet.</p> : decisions.map((table) => (
            <details key={table.id} className="border-y border-border py-3">
              <summary className="cursor-pointer text-sm"><span className="font-medium">{table.name}</span><span className="ml-2 font-mono text-[11px] text-muted-foreground">{table.id} · v{table.version} · {table.decisions.length} decisions</span></summary>
              <div className="mt-2 space-y-1">
                {table.decisions.map((decision, index) => (
                  <div key={index} className="rounded bg-muted px-2 py-1 font-mono text-[11px]">{JSON.stringify(decision)}</div>
                ))}
                <Button size="sm" variant="outline" disabled={!actor.trim() || busy === table.id} onClick={() => void recordDecision(table.id)}>Record decision</Button>
              </div>
            </details>
          ))}
        </section>
    </>
  );

  const legacyRuns = (
    <>
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Recent runs</h2>
          {runs.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : runs.map((run) => (
            <button key={run.runId} type="button" className="flex w-full items-center justify-between gap-3 border-y border-border py-3 text-left hover:bg-muted/40" onClick={() => void openRun(run)} data-flow-run={run.runId}>
              <span><span className="block font-mono text-xs">{run.runId}</span><span className="text-xs text-muted-foreground">{run.flowId} · v{run.flowVersion} · {new Date(run.finishedAt).toLocaleString()}</span></span>
              <span className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">{run.runHash.slice(0, 16)}… <ChevronRight className="size-3.5" /></span>
            </button>
          ))}
        </section>
    </>
  );

  const runDetail = (
    <>
        {selectedRun ? (
          <section className="space-y-3" data-flow-run-detail={selectedRun.runId}>
            <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-medium">{flowName(selectedRun.flowId)} run</h2><Button size="sm" variant="ghost" onClick={() => { setSelectedRun(null); setEvidence(null); }}>Close</Button></div>
            {simple ? (
              <div className="text-sm text-muted-foreground" data-flow-run-plain-summary>
                <span className={selectedRun.status === "failed" ? "text-destructive" : undefined}>{selectedRun.status === "failed" ? "Did not finish" : "Finished"}</span>
                {selectedRun.finishedAt ? ` · ${shortWhen(selectedRun.finishedAt)}` : ""}
                {evidence ? <span className="block text-xs" data-flow-ledger-line>Ledger {(evidence as { verified?: boolean }).verified ? "verified" : "not verified"} · {((evidence as { ledger?: unknown[] }).ledger ?? []).length} events</span> : null}
              </div>
            ) : (
              <>
                <div className="text-xs text-muted-foreground" data-flow-run-summary>v{selectedRun.flowVersion}{selectedRun.status ? ` · ${selectedRun.status}` : ""} · {stepSummary(selectedRun.steps ?? [])}{selectedRun.finishedAt ? ` · finished ${new Date(selectedRun.finishedAt).toLocaleString()}` : ""}</div>
                {evidence ? <p className="text-xs text-muted-foreground" data-flow-ledger-line>Ledger {(evidence as { verified?: boolean }).verified ? "verified" : "not verified"} · {((evidence as { ledger?: unknown[] }).ledger ?? []).length} events</p> : null}
              </>
            )}
            {selectedRun.error ? <p className="text-sm text-destructive">{selectedRun.error}</p> : null}
            <div className="space-y-2" data-flow-artifacts>
              <h3 className="text-xs font-medium text-muted-foreground">Results</h3>
              {Object.entries(selectedRun.outputs ?? {}).length === 0 ? <p className="text-xs text-muted-foreground">This run saved no files.</p> : (
                <div className="divide-y divide-border border-y border-border">
                  {Object.entries(selectedRun.outputs ?? {}).flatMap(([name, output]) => {
                    if (Array.isArray(output)) {
                      return output.filter((entry): entry is string => typeof entry === "string").map((path, index) => (
                        <ArtifactPathRow key={`${name}-${index}`} label={`${name} ${index + 1}`} path={path} sessionId={sessionId} workspaceRoot={workspaceRoot} plain={simple} />
                      ));
                    }
                    const record = output as { path?: string; sha256?: string; screenshots?: string[] };
                    return [
                      ...(record?.path ? [<ArtifactPathRow key={name} label={name} path={record.path} detail={record.sha256 ? record.sha256.slice(0, 16) : undefined} sessionId={sessionId} workspaceRoot={workspaceRoot} plain={simple} />] : []),
                      ...(record?.screenshots ?? []).map((path, index) => (
                        <ArtifactPathRow key={`${name}-shot-${index}`} label={`${name} screenshot ${index + 1}`} path={path} sessionId={sessionId} workspaceRoot={workspaceRoot} plain={simple} />
                      )),
                    ];
                  })}
                </div>
              )}
            </div>
            <details className="group border-t border-border pt-3" data-flow-technical>
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground"><ChevronRight className="size-3 transition-transform group-open:rotate-90" />Technical details</summary>
              <div className="mt-3 space-y-3">
            <div className="font-mono text-[11px] text-muted-foreground">run {selectedRun.runId} · {selectedRun.runHash}</div>
            {simple ? (
              <div className="text-xs text-muted-foreground" data-flow-run-summary>
                v{selectedRun.flowVersion}{selectedRun.status ? ` · ${selectedRun.status}` : ""} · {stepSummary(selectedRun.steps ?? [])}
              </div>
            ) : null}
            {(() => {
              const previous = runs.find((run) => run.flowId === selectedRun.flowId && run.runId !== selectedRun.runId);
              if (!previous) return null;
              const previousSteps = new Map((previous.steps ?? []).map((step) => [step.stepId, step]));
              return <div className="space-y-2" data-flow-replay-diff><h3 className="text-xs font-medium text-muted-foreground">Compared with {previous.runId}</h3>{(selectedRun.steps ?? []).map((step) => { const prior = previousSteps.get(step.stepId); const changed = prior?.outputHash !== step.outputHash; return <div key={step.stepId} className="flex justify-between border-b border-border py-2 text-xs"><span>{step.stepId}</span><span className={changed ? "text-warning" : "text-muted-foreground"}>{changed ? "changed" : "same"}{prior?.mode === "cached" || step.mode === "cached" ? " · cached" : ""}</span></div>; })}</div>;
            })()}
            <div className="space-y-2">
              {(selectedRun.steps ?? []).map((step) => (
                <div key={step.stepId} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-xs">
                  <span className="font-medium">{step.stepId} <span className="font-mono text-muted-foreground">{step.op}</span></span>
                  <span className="font-mono text-[11px] text-muted-foreground">{step.mode} · {step.outputHash.slice(0, 16)}…</span>
                </div>
              ))}
            </div>
            {(() => {
              const dataEvidence = (evidence as { run?: { dataEvidence?: Array<{
                stepId: string; snapshotId: string; queryHash: string;
                parquetFiles: Array<{ table: string; file: string; rows: number; sha256: string }>;
                rowLineage: { method: string; granularity: string; sourceRowCount: number; sourceTables: Array<{ table: string; parquetFile: string; rows: number }>; truncated: boolean };
                columnLineage: Array<{ result: string; sources: Array<{ table: string; column: string }> }>;
              }> } } | null)?.run?.dataEvidence;
              if (!Array.isArray(dataEvidence) || dataEvidence.length === 0) return null;
              return <div className="space-y-2" data-flow-data-lineage><h3 className="text-xs font-medium text-muted-foreground">Data lineage</h3>{dataEvidence.map((entry) => (
                <div key={entry.stepId} className="space-y-2 border-b border-border py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{entry.stepId}</span><span className="font-mono text-[11px] text-muted-foreground">snapshot {entry.snapshotId} · {entry.rowLineage.method} · {entry.rowLineage.granularity} lineage</span></div>
                  <div className="flex flex-wrap gap-2">{entry.parquetFiles.map((file) => <span key={file.table} className="rounded bg-muted px-2 py-1 font-mono text-[11px]">{file.table} · {file.rows} rows · {file.sha256.slice(0, 12)}…</span>)}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">query {entry.queryHash.slice(0, 16)}… · source rows {entry.rowLineage.sourceRowCount}{entry.rowLineage.truncated ? " (truncated)" : ""}</div>
                  <div className="space-y-1">{entry.columnLineage.map((column) => <div key={column.result} className="font-mono text-[11px]"><span className="font-medium">{column.result}</span>{column.sources.length ? <span className="text-muted-foreground"> ← {column.sources.map((source) => `${source.table}.${source.column}`).join(", ")}</span> : <span className="text-warning"> ← no source column resolved</span>}</div>)}</div>
                </div>
              ))}</div>;
            })()}
            <div className="flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => void openRun(selectedRun)}>Refresh evidence</Button>{evidence ? <span className="text-xs text-muted-foreground">Evidence loaded</span> : null}</div>
            {evidence ? <pre className="max-h-80 overflow-auto border-y border-border bg-muted py-3 text-[11px]">{display(evidence)}</pre> : null}
              </div>
            </details>
          </section>
        ) : null}
    </>
  );

  return (
    <FlowsPageShell simple={simple}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Flows</h1>
          {simple ? null : <p className="mt-1 text-sm text-muted-foreground">Draft, run, inspect, and approve repeatable finance processes.</p>}
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground" htmlFor="finance-client">Client</label>
          <select id="finance-client" className="h-8 max-w-48 rounded-md border border-border bg-background px-2 text-sm" value={activeClientId} disabled={Boolean(busy)} onChange={(event) => void switchClient(event.target.value)}>
            {clients.length === 0 ? <option value="">No client</option> : clients.map((client) => <option key={client.id} value={client.id}>{client.name} · {client.baseCurrency}</option>)}
          </select>
          <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void createClient()}>New client</Button>
          {simple ? null : (
            <>
              <span className="text-xs text-muted-foreground">Local actor</span>
              <span className="rounded border border-border px-2 py-1 text-sm" data-local-actor>{actor}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{actorRoles.join(", ") || "no roles"}</span>
            </>
          )}
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={Boolean(busy)}><RefreshCw className="size-3.5" /> Refresh</Button>
          {onClose ? <Button variant="ghost" size="sm" onClick={onClose}>Back to chat</Button> : null}
        </div>
      </header>

      {workbench === "none" ? <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">Flow authoring and approvals need the YoraitoWork desktop app, or the web version started with <code>pnpm yoraito:web</code>.</p> : null}
      {/* Sticky: this page is long, and a result that appears above the fold looks like nothing happened. */}
      {error ? <p role="alert" data-flow-error className="sticky top-2 z-20 rounded-md border border-destructive/40 bg-background p-3 text-sm text-destructive shadow-sm">{error}</p> : null}
      {message ? (
        <div role="status" data-flow-message className="sticky top-2 z-20 flex items-center justify-between gap-3 rounded-md bg-background p-3 text-sm shadow-sm">
          <span>{message}</span>
          {finishedRun ? <Button size="sm" variant="ghost" className="h-7 shrink-0" data-flow-open-run onClick={() => void openRun(finishedRun)}>Open run</Button> : null}
        </div>
      ) : null}

      {simple ? (
        <>
          <FlowsAttention
            pending={pending}
            approvedToResume={approved}
            failedRuns={unsettledFailures(runs)}
            flowName={flowName}
            canApprove={Boolean(actor.trim()) && (actorRoles.includes("reviewer") || actorRoles.includes("admin"))}
            busy={busy}
            onApprove={(approval) => void approve(approval as ApprovalSummary)}
            onResume={(approval) => void resume(approval as ApprovalSummary)}
            onOpenRun={(run) => void openRun(run as RunSummary)}
          />
          <FlowsList
            flows={flows}
            paths={flowPaths}
            busy={busy}
            canChoose={workbench === "desktop" || workbench === "web"}
            onPathChange={setPath}
            onChoose={(flowId, slot, kind) => void chooseFile(flowId, slot, kind)}
            onRun={(flow) => void run(flow as FlowSummary)}
          />
          <FlowsRecentRuns runs={runs} flowName={flowName} onOpen={(run) => void openRun(run as RunSummary)} />
          {runDetail}
        </>
      ) : null}

      <JournalSection roles={actorLoaded ? actorRoles : undefined} currency={clients.find((client) => client.id === activeClientId)?.baseCurrency} />

      {simple ? (
        <details className="group text-sm" data-flows-advanced>
          <summary className="flex cursor-pointer select-none list-none items-center gap-1 py-2 font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />Advanced
          </summary>
          <div className="mt-3 space-y-6">
            <p className="text-xs text-muted-foreground">Signed in as <span data-local-actor>{actor}</span>{actorRoles.length ? ` (${actorRoles.join(", ")})` : ""}</p>
            {sourcesAndCapabilities}
            {advancedTop}
            {schedulesAndDecisions}
          </div>
        </details>
      ) : (
        <>
          {sourcesAndCapabilities}
          {advancedTop}
          {approvalQueues}
          {schedulesAndDecisions}
          {legacyRuns}
          {runDetail}
        </>
      )}

      <PromptDialog
        open={dialog?.kind === "client"}
        title="New company"
        submitLabel="Create company"
        fields={clientFields}
        busy={Boolean(busy)}
        onSubmit={submitClient}
        onCancel={() => setDialog(null)}
      />
      <PromptDialog
        open={dialog?.kind === "decision"}
        title="Record a decision"
        submitLabel="Record decision"
        fields={decisionFields}
        busy={Boolean(busy)}
        onSubmit={(values) => (dialog?.kind === "decision" ? submitDecision(dialog.tableId, values) : undefined)}
        onCancel={() => setDialog(null)}
      />
      <FolderPickerDialog
        open={Boolean(folderPick)}
        title={folderPick?.title ?? "Choose a folder"}
        onChoose={(path) => { folderPick?.onChoose(path); setFolderPick(null); }}
        onCancel={() => setFolderPick(null)}
      />
    </FlowsPageShell>
  );
}
