export type PilotTaskStatus = "not_started" | "done" | "blocked";

export type PilotTaskId = "brand" | "calc" | "bank-rec" | "local-model" | "watch-me";

export type PilotTask = {
  id: PilotTaskId;
  title: string;
  description: string;
  href: string;
  status: PilotTaskStatus;
  note: string;
};

export type PilotSession = {
  version: 1;
  mode: "read_only";
  createdAt: string;
  tasks: PilotTask[];
  model: { baseUrl: string; model: string; connected: boolean };
  recording: { name: string | null; notes: string };
  feedback: string;
};

const TASKS: Omit<PilotTask, "status" | "note">[] = [
  {
    id: "brand",
    title: "Open the branded shell",
    description: "Check the Yoraito name, colours, type, and installer-facing surfaces.",
    href: "/brand.html",
  },
  {
    id: "calc",
    title: "Prove a spreadsheet total",
    description: "Click a total and inspect the formula, source cells, cached value, and recalculation.",
    href: "/calc-receipt.html?scenario=match",
  },
  {
    id: "bank-rec",
    title: "Reconcile a bank statement",
    description: "Load a scenario or upload CSV/TSV/XLSX, run the matcher, and inspect exceptions.",
    href: "/bank-rec.html",
  },
  {
    id: "local-model",
    title: "Connect the local model",
    description: "Probe MLX on :11500 and ask it to explain a receipt or exception.",
    href: "/calc-receipt.html?scenario=stale",
  },
  {
    id: "watch-me",
    title: "Record a walkthrough",
    description: "Share a screen, narrate the steps, and save the recording with notes.",
    href: "#watch-me",
  },
];

export function createPilotSession(overrides: Partial<Omit<PilotSession, "version" | "mode" | "tasks">> & { tasks?: Partial<Record<PilotTaskId, Partial<Pick<PilotTask, "status" | "note">>>> } = {}): PilotSession {
  const taskOverrides = overrides.tasks ?? {};
  return {
    version: 1,
    mode: "read_only",
    createdAt: overrides.createdAt ?? "2026-10-30T00:00:00.000Z",
    model: overrides.model ?? {
      baseUrl: "http://127.0.0.1:11500",
      model: "mlx-community/Qwen3.5-4B-MLX-4bit",
      connected: false,
    },
    recording: overrides.recording ?? { name: null, notes: "" },
    feedback: overrides.feedback ?? "",
    tasks: TASKS.map((task) => ({
      ...task,
      status: taskOverrides[task.id]?.status ?? "not_started",
      note: taskOverrides[task.id]?.note ?? "",
    })),
  };
}

export function markPilotTask(session: PilotSession, id: PilotTaskId, status: PilotTaskStatus, note?: string): PilotSession {
  return {
    ...session,
    tasks: session.tasks.map((task) =>
      task.id === id ? { ...task, status, note: note ?? task.note } : task,
    ),
  };
}

export type PilotReport = {
  version: 1;
  mode: "read_only";
  createdAt: string;
  summary: { done: number; total: number; blocked: number; completion: number };
  model: PilotSession["model"];
  recording: PilotSession["recording"];
  tasks: PilotTask[];
  feedback: string;
};

export function buildPilotReport(session: PilotSession): PilotReport {
  const done = session.tasks.filter((task) => task.status === "done").length;
  const blocked = session.tasks.filter((task) => task.status === "blocked").length;
  return {
    version: 1,
    mode: "read_only",
    createdAt: session.createdAt,
    summary: {
      done,
      total: session.tasks.length,
      blocked,
      completion: session.tasks.length === 0 ? 0 : done / session.tasks.length,
    },
    model: session.model,
    recording: session.recording,
    tasks: session.tasks,
    feedback: session.feedback,
  };
}
