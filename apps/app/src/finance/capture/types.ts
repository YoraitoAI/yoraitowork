import type { JsonValue } from "../flows/schema";

export type CapturedToolCall = {
  callId: string;
  tool: string;
  operation?: string;
  status: "completed" | "unsupported" | "failed";
  input: JsonValue;
  output?: JsonValue;
  inputHash: string;
  outputHash?: string;
  startedAt?: string;
  finishedAt?: string;
  source: { sessionId: string; messageId: string; partId: string };
  warning?: string;
};

export type UnsupportedCapture = { callId: string; tool: string; reason: string };

export type CaptureDraft = {
  sourceSessionId: string;
  sourceMessageIds: string[];
  calls: CapturedToolCall[];
  unsupported: UnsupportedCapture[];
  warnings: string[];
  suggestions: CaptureInputSuggestion[];
};

export type CaptureInputSuggestion = {
  slot: string;
  label: string;
  stepIndex: number;
  path: string;
  kind: "file" | "url" | "date" | "entity" | "text";
  sample: string;
};
