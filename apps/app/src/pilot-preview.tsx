/** @jsxImportSource react */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { BrandMark, EvidenceChip, StatusPill } from "./brand";
import { financeTools } from "./finance/tools";
import {
  buildPilotReport,
  createPilotSession,
  markPilotTask,
  type PilotSession,
  type PilotTask,
  type PilotTaskStatus,
} from "./pilot";

function statusPill(status: PilotTaskStatus): { status: "completed" | "blocked" | "not_started"; label: string } {
  if (status === "done") return { status: "completed", label: "Done" };
  if (status === "blocked") return { status: "blocked", label: "Blocked" };
  return { status: "not_started", label: "Not started" };
}

function downloadJson(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function useScreenRecorder() {
  const [recording, setRecording] = React.useState(false);
  const [url, setUrl] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState("");
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunksRef = React.useRef<BlobPart[]>([]);

  React.useEffect(() => () => {
    recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const start = async () => {
    setMessage("");
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMessage("Screen recording is not available in this browser. Use notes or a file upload.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        setUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        setMessage("Recording captured. Download it, then add notes.");
      };
      recorderRef.current = recorder;
      streamRef.current = stream;
      recorder.start();
      setRecording(true);
      setMessage("Recording. Show the task in your browser, then stop.");
    } catch {
      setMessage("Screen sharing was cancelled or blocked.");
    }
  };

  const stop = () => recorderRef.current?.stop();

  return { recording, url, message, start, stop };
}

export function PilotPreview() {
  const [session, setSession] = React.useState<PilotSession>(() => createPilotSession());
  const [modelStatus, setModelStatus] = React.useState<"idle" | "testing" | "ready" | "error">("idle");
  const [modelMessage, setModelMessage] = React.useState("");
  const recorder = useScreenRecorder();
  const report = buildPilotReport(session);

  const setTask = (task: PilotTask, status: PilotTaskStatus) => {
    setSession((current) => markPilotTask(current, task.id, status));
  };

  const testLocalModel = async () => {
    setModelStatus("testing");
    setModelMessage("");
    const probe = (await financeTools.call("finance.local_model.probe", {
      config: { baseUrl: session.model.baseUrl, model: session.model.model, timeoutMs: 10_000 },
    })) as { ok: boolean; model?: string; message?: string };
    if (probe.ok) {
      setModelStatus("ready");
      setModelMessage(`Connected · ${probe.model}`);
      setSession((current) => ({ ...current, model: { ...current.model, connected: true } }));
    } else {
      setModelStatus("error");
      setModelMessage(probe.message ?? "Local model is not available.");
      setSession((current) => ({ ...current, model: { ...current.model, connected: false } }));
    }
  };

  const useSample = () => {
    setSession((current) => {
      let next = current;
      for (const id of ["brand", "calc", "bank-rec", "local-model"] as const) {
        next = markPilotTask(next, id, "done");
      }
      return {
        ...next,
        model: { ...next.model, connected: true },
        recording: {
          name: "sample-walkthrough.webm",
          notes: "Opened the brand board, checked a stale total, ran bank rec, and asked MLX to explain the exception.",
        },
        feedback: "Sample walkthrough. Replace with the pilot user's notes before sharing.",
      };
    });
  };

  const exportReport = () => {
    downloadJson(`yoraito-pilot-${session.createdAt.slice(0, 10)}.json`, buildPilotReport(session));
  };

  return (
    <main className="min-h-screen bg-[var(--dls-background)] px-8 py-8 text-[var(--dls-text-primary)]" data-testid="pilot-preview">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <BrandMark />
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-[var(--dls-border)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">
              Read-only pilot
            </span>
            <EvidenceChip artefacts={report.summary.done} exceptions={report.summary.blocked} />
          </div>
        </header>

        <div className="mt-10 max-w-3xl">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--yoraito-gold-ink)]">
            design partner pilot · v0
          </p>
          <h1 className="mt-3 text-[34px] leading-tight font-semibold tracking-[-0.02em]">
            Walk through five tasks. Leave a trail.
          </h1>
          <p className="mt-3 text-[14px] leading-6 text-[var(--dls-text-secondary)]">
            No production writes. No ERP credentials required. Show the work in your browser, record it
            if you choose, and export one report for the review.
          </p>
        </div>

        <section className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            ["Read-only", "No journal, bill, or ledger write is enabled in this build."],
            ["Local model", "MLX is the default; MLX/Ollama/vLLM/LM Studio are interchangeable."],
            ["Pilot report", "Tasks, recording notes, model state, and feedback in one JSON file."],
          ].map(([title, body]) => (
            <div key={title} className="rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)] p-4">
              <p className="text-[13px] font-semibold">{title}</p>
              <p className="mt-1 text-[12px] leading-5 text-[var(--dls-text-secondary)]">{body}</p>
            </div>
          ))}
        </section>

        <section className="mt-6 rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dls-border)] px-4 py-3">
            <h2 className="text-[16px] font-semibold">Pilot tasks</h2>
            <span className="font-mono text-[11px] text-[var(--dls-text-secondary)]" data-testid="pilot-summary">
              {report.summary.done}/{report.summary.total} done · {report.summary.blocked} blocked
            </span>
          </div>
          {session.tasks.map((task) => (
            <div
              key={task.id}
              data-testid={`task-${task.id}`}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dls-border)] px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-[13px] font-medium">{task.title}</p>
                <p className="text-[12px] text-[var(--dls-text-secondary)]">{task.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={statusPill(task.status).status} label={statusPill(task.status).label} />
                <a href={task.href} className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[11px]">
                  Open
                </a>
                <button
                  type="button"
                  data-testid={`mark-${task.id}`}
                  onClick={() => setTask(task, task.status === "done" ? "not_started" : "done")}
                  className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[11px]"
                >
                  {task.status === "done" ? "Undo" : "Mark done"}
                </button>
              </div>
            </div>
          ))}
        </section>

        <section className="mt-6 grid gap-6 lg:grid-cols-[1.1fr_1fr]" id="watch-me">
          <div className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[16px] font-semibold">Watch me</h2>
              <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">
                Screen + notes
              </span>
            </div>
            <p className="mt-2 text-[12px] leading-5 text-[var(--dls-text-secondary)]">
              Share a browser window and do the task. The pilot records the walkthrough; add notes
              for the steps. The desktop build will attach DOM events and turn the walkthrough into a recipe.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="start-recording"
                onClick={recorder.recording ? recorder.stop : recorder.start}
                className="rounded-md bg-[var(--dls-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--dls-accent-fg)]"
              >
                {recorder.recording ? "Stop recording" : "Start screen recording"}
              </button>
              {recorder.url ? (
                <a
                  href={recorder.url}
                  download="yoraito-walkthrough.webm"
                  data-testid="download-recording"
                  className="rounded-md border border-[var(--dls-border)] px-3 py-1.5 text-[12px]"
                >
                  Download recording
                </a>
              ) : null}
              <button
                type="button"
                data-testid="sample-walkthrough"
                onClick={useSample}
                className="rounded-md border border-[var(--dls-border)] px-3 py-1.5 text-[12px]"
              >
                Use sample walkthrough
              </button>
            </div>
            <p className="mt-2 text-[11px] text-[var(--dls-text-secondary)]" data-testid="recording-status">
              {recorder.message || "Not recording."}
            </p>
            <label className="mt-4 block text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Walkthrough notes</span>
              <textarea
                data-testid="recording-notes"
                value={session.recording.notes}
                onChange={(event) =>
                  setSession((current) => ({
                    ...current,
                    recording: { ...current.recording, notes: event.target.value },
                  }))
                }
                rows={4}
                className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2.5 py-2 text-[12px]"
              />
            </label>
          </div>

          <div className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5">
            <h2 className="text-[16px] font-semibold">Local model</h2>
            <p className="mt-1 text-[12px] text-[var(--dls-text-secondary)]">
              {session.model.baseUrl} · {session.model.model}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                data-testid="test-pilot-model"
                onClick={testLocalModel}
                className="rounded-md border border-[var(--dls-border)] px-3 py-1.5 text-[12px]"
              >
                {modelStatus === "testing" ? "Testing…" : "Test local model"}
              </button>
              <StatusPill
                status={modelStatus === "ready" ? "completed" : modelStatus === "error" ? "blocked" : "not_started"}
                label={modelStatus === "ready" ? "Connected" : modelStatus === "error" ? "Unavailable" : "Not tested"}
              />
            </div>
            {modelMessage ? <p className="mt-2 text-[11px] text-[var(--dls-text-secondary)]" data-testid="pilot-model-status">{modelMessage}</p> : null}

            <label className="mt-5 block text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Feedback</span>
              <textarea
                data-testid="pilot-feedback"
                value={session.feedback}
                onChange={(event) => setSession((current) => ({ ...current, feedback: event.target.value }))}
                rows={4}
                placeholder="What worked, what broke, what you would change."
                className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2.5 py-2 text-[12px]"
              />
            </label>
            <button
              type="button"
              data-testid="export-pilot-report"
              onClick={exportReport}
              className="mt-3 rounded-md bg-[var(--dls-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--dls-accent-fg)]"
            >
              Export pilot report
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("pilot-root");
  if (root) createRoot(root).render(<PilotPreview />);
}
