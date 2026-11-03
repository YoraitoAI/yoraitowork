export type LocalModelConfig = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Qwen3-class models default to visible reasoning; "off" keeps the answer clean. */
  thinking?: "auto" | "off" | "on";
  /** Escape hatch for provider-specific body fields (for example chat_template_kwargs). */
  extraBody?: Record<string, unknown>;
  /** Maximum completion tokens; defaults to 400 and is capped at 4096. */
  maxTokens?: number;
  /** Maximum total prompt characters before the request is refused. */
  maxPromptChars?: number;
};

export type LocalModelFailure =
  | "unreachable"
  | "timeout"
  | "unauthorized"
  | "model_missing"
  | "server_error"
  | "bad_response"
  | "too_large";

export class LocalModelError extends Error {
  readonly code: LocalModelFailure;

  constructor(code: LocalModelFailure, message: string) {
    super(message);
    this.name = "LocalModelError";
    this.code = code;
  }
}

type FetchLike = typeof fetch;

export function normalizeLocalModelBaseUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) throw new LocalModelError("unreachable", "A local model URL is required.");
  return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

function authHeaders(config: LocalModelConfig): Record<string, string> {
  return config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};
}

async function request(
  config: LocalModelConfig,
  path: string,
  init: RequestInit,
  fetchImpl: FetchLike,
): Promise<Response> {
  const timeoutMs = config.timeoutMs ?? 4_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(`${normalizeLocalModelBaseUrl(config.baseUrl)}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(config),
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new LocalModelError("timeout", `Local model did not respond within ${timeoutMs} ms.`);
    }
    throw new LocalModelError(
      "unreachable",
      `Could not reach the local model at ${config.baseUrl}.`,
    );
  } finally {
    clearTimeout(timer);
  }
}

export type LocalModelProbe =
  | { ok: true; models: string[]; model: string }
  | { ok: false; code: LocalModelFailure; message: string };

/** Verify an OpenAI-compatible local endpoint before any task uses it. */
export async function probeLocalModel(
  config: LocalModelConfig,
  fetchImpl: FetchLike = fetch,
): Promise<LocalModelProbe> {
  try {
    const response = await request(config, "/models", { method: "GET" }, fetchImpl);
    if (response.status === 401 || response.status === 403) {
      return { ok: false, code: "unauthorized", message: "The local model rejected the key." };
    }
    if (!response.ok) {
      return {
        ok: false,
        code: "server_error",
        message: `The local model returned HTTP ${response.status}.`,
      };
    }
    const body = (await response.json()) as { data?: { id?: string }[] };
    const models = (body.data ?? []).map((entry) => entry.id).filter((id): id is string => Boolean(id));
    if (models.length === 0) {
      return { ok: false, code: "model_missing", message: "The endpoint has no models loaded." };
    }
    if (!models.includes(config.model)) {
      return {
        ok: false,
        code: "model_missing",
        message: `The endpoint does not expose ${config.model}.`,
      };
    }
    return { ok: true, models, model: config.model };
  } catch (error) {
    if (error instanceof LocalModelError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: "unreachable", message: "The local model check failed." };
  }
}

export type LocalModelMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type LocalModelReply = {
  content: string;
  model: string;
};

/** One bounded, non-streaming OpenAI-compatible completion. No cloud fallback. */
export async function chatLocalModel(
  config: LocalModelConfig,
  messages: LocalModelMessage[],
  fetchImpl: FetchLike = fetch,
): Promise<LocalModelReply> {
  const promptChars = messages.reduce((total, message) => total + message.content.length, 0);
  const maxPromptChars = config.maxPromptChars ?? 24_000;
  if (promptChars > maxPromptChars) {
    throw new LocalModelError("too_large", `Local model prompt is ${promptChars} characters; the limit is ${maxPromptChars}.`);
  }
  const maxTokens = Math.min(Math.max(1, config.maxTokens ?? 400), 4_096);
  const thinkingOff =
    config.thinking === "off" ||
    ((config.thinking ?? "auto") === "auto" && /qwen3/i.test(config.model));
  const response = await request(
    config,
    "/chat/completions",
    {
      method: "POST",
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0,
        stream: false,
        max_tokens: maxTokens,
        ...(thinkingOff ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        ...(config.extraBody ?? {}),
      }),
    },
    fetchImpl,
  );

  if (response.status === 401 || response.status === 403) {
    throw new LocalModelError("unauthorized", "The local model rejected the key.");
  }
  if (!response.ok) {
    throw new LocalModelError("server_error", `The local model returned HTTP ${response.status}.`);
  }

  let body: { model?: string; choices?: { message?: { content?: string } }[] };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new LocalModelError("bad_response", "The local model returned malformed JSON.");
  }

  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new LocalModelError("bad_response", "The local model returned no message content.");
  }
  return { content: content.trim(), model: body.model ?? config.model };
}
