# Local Model Install — Batteries-Included for Accountants

| | |
|---|---|
| Goal | A non-technical accountant installs Yoraito, clicks once, and has a working local model. No terminal, no model names, no Python. |
| Applies to | macOS (Apple Silicon + Intel), Windows, Linux |
| Status | Spec; model/runtime shortlist to be benchmarked |
| Companion | `YORAITO-PLATFORM-PLAN.md` §4, `PLAIN-ENGLISH-PLAN.md`, `OPENWORK-AGENT-NATIVE-ACCOUNTING.md` |

> **One sentence:** the installer ships the app; on first run it recommends, downloads, verifies, and starts a local model sized to the machine — or connects to a cloud model if the user prefers.

---

## 1. Product experience

### 1.1 First run (accountant-facing)

1. **Welcome + privacy.** “Your files stay on this computer unless you choose a cloud model.”
2. **How should Yoraito think?**
   - **On this computer** (recommended for privacy).
   - **In the cloud** (bring your own key, or sign in later).
   - **Both** (local for sensitive/simple work; cloud for heavy work).
3. **Hardware check.** RAM, free disk, CPU/GPU, OS. Recommended model and download size shown in plain language:
   - “Essential — works on most laptops — 3 GB download.”
   - “Professional — better reasoning — 6 GB download.”
   - “Power — for large workstations — 18 GB download.”
4. **Download.** Progress bar, pause/resume, cancel, checksum verification. No account required.
5. **Quick test.** Summarise a sample email, extract a sample invoice, make one tool call. If it fails, offer retry or cloud.
6. **Ready.** Default routing is set; the user can change it later in Settings → AI.

No model names, no context-window sliders, no Python. Advanced users can open “Model details” to see the model, runtime, quantisation, licence, and path.

### 1.2 Settings

- **AI engine:** Local · Cloud · Both.
- **Local model:** Essential / Professional / Power / Custom file.
- **Cloud provider:** OpenAI-compatible base URL, key, model.
- **Routing:** automatic (sensitive → local; heavy → cloud) or per-task override.
- **Air-gapped mode:** cloud disabled; local only.
- **Storage:** model size, free disk, remove model, re-download, update.
- **Test:** run the local health check and a sample tool call.

### 1.3 Offline / air-gapped

- **Offline installer** with the Essential model included (large download; for firms with restricted networks).
- **USB / internal mirror**: import a signed model pack from a file.
- Once installed, no network is required for local mode.

---

## 2. Hardware guidance

| Pack | Model class | Download (Q4) | RAM guidance | Disk | Use |
|---|---|---|---|---|---|
| **Essential** | 3–4B instruct, tool calling | ~2–3 GB | 8 GB+ (slow), 16 GB comfortable | 6 GB free | Email, extraction, classification, simple Q&A |
| **Professional** | 7–8B instruct, tool calling | ~5–6 GB | 16 GB+ | 10 GB free | Better drafting, mapping, light reconciliation |
| **Power** | 14B–32B instruct | ~9–20 GB | 32 GB+ or GPU | 25–40 GB free | Complex reasoning, long documents; still not a substitute for a strong cloud model |

Rules:

- CPU-only 7–8B is usable for extraction and drafting but slow for long reasoning.
- Apple Silicon (MLX or Metal) is materially faster.
- Windows laptops are often 16 GB; default to Professional only if the check passes, otherwise Essential.
- Never download a model without showing size and asking.
- Do not bundle weights in the base installer; download on first run. Offer an offline installer separately.

---

## 3. Runtime

| Platform | Runtime | Why |
|---|---|---|
| macOS Apple Silicon | **MLX** (preferred) or llama.cpp | Fast, low power |
| macOS Intel | llama.cpp | Broad support |
| Windows | llama.cpp (GGUF) | No Python; GPU optional |
| Linux | llama.cpp | Broad support |
| Existing Ollama users | Ollama (optional) | Reuse if present; not required |

Implementation options:

- **`node-llama-cpp`** in an Electron worker (single app, no external service).
- **`llama-server` sidecar** spawned by the app (simpler isolation, extra process).
- **MLX sidecar** on Apple Silicon (fast; adds a Python/MLX runtime; keep optional).
- **Ollama adapter** for users who already run it.

Recommendation: start with **llama.cpp via `node-llama-cpp`** for one cross-platform path; add MLX on Apple Silicon once the product flow is stable. Do not require Python.

---

## 4. Model shortlist

Evaluate, do not assume. Requirements: native tool calling, JSON mode, 32k+ context, acceptable licence, quantised GGUF/MLX.

| Candidate | Why | Licence check |
|---|---|---|
| Qwen2.5 / Qwen3 7B–14B | Strong tool calling and multilingual; Apache-2.0 for many sizes | Verify exact model card |
| Mistral 7B / Small | Apache-2.0; good instruction following | Verify exact model card |
| Phi-3.5 / Phi-4 mini | MIT; small and fast | Verify model card |
| Llama 3.2 3B / 3.3 70B | Good ecosystem; community licence | Llama licence terms, attribution |
| Gemma 3 | Strong small models | Gemma terms; commercial restrictions |

**Recommendation:** ship one Apache-2.0/MIT model per pack where possible, to avoid licence friction. Include the model licence and attribution in About → Licences. Do not use a model whose licence forbids commercial use.

Embeddings: a small local embedding model (~100 MB) for search, account mapping, and document retrieval. OCR: Tesseract/PaddleOCR locally; a vision model is optional.

---

## 5. Download, verify, update

- **Manifest:** model id, version, quantisation, size, SHA-256, licence, minimum app version, capabilities (tool calling, vision, context).
- **Source:** pinned Hugging Face revision or Yoraito CDN; HTTPS; resumable download.
- **Verify:** SHA-256 and signature; refuse on mismatch.
- **Install:** into `userData/models/<id>/`; atomic rename; no partial model.
- **Update:** background download; switch only after verification; keep previous version for rollback.
- **Remove:** delete weights; keep recipes/audit.
- **Telemetry:** none by default; download logs local only.

---

## 6. Capability registry and routing

Each model entry declares:

```json
{
  "id": "yoraito-essential-v1",
  "params": "4B",
  "context": 32768,
  "toolCalling": true,
  "jsonMode": true,
  "vision": false,
  "languages": ["en", "hi"],
  "licence": "Apache-2.0",
  "sizeBytes": 2500000000,
  "sha256": "..."
}
```

Routing:

| Task | Default |
|---|---|
| Document extraction, email triage/draft, classification | Local |
| Simple Q&A over files | Local |
| Account mapping suggestions | Local + human confirm |
| Bank reconciliation, complex planning, code/SQL | Cloud (or Power local if the user insists) |
| Anything the user marks “sensitive” | Local; if the local model cannot do it, pause and ask |

No silent fallback. If the local model fails a tool call or a check, the run pauses with a clear message.

---

## 7. Failure modes

| Failure | UX |
|---|---|
| Not enough disk | Show required vs free; offer Essential or cloud |
| Download interrupted | Resume; verify; retry |
| Checksum mismatch | Delete partial; retry; report |
| Model too slow | Warn after the first task; offer cloud/Essential |
| Tool calling unsupported | Use JSON/grammar fallback; if still failing, route to cloud or ask |
| Out of memory | Unload model; suggest smaller pack; retry |
| Cloud key invalid | Keep local; show fix |
| Air-gapped + no model | Prompt offline installer/USB import |

---

## 7.1 Testing the local path

- Unit tests use `apps/app/test-support/fake-local-model.mjs`: ready, missing model, HTTP 500, timeout, malformed response.
- Optional live test:

```bash
OPENWORK_LOCAL_MODEL_BASE_URL=http://127.0.0.1:11434 \
OPENWORK_LOCAL_MODEL_MODEL=qwen2.5:7b-instruct \
pnpm --filter @openwork/app test:local-model
```

- The live test is skipped when unset; it is never reported as passed.
- The demo uses the fake endpoint so it is deterministic in CI; record a separate real-model demo when a model is installed.

## 7.2 Verified locally (2026-10-30)

- **MLX** `:11500`, `mlx-community/Qwen3.5-4B-MLX-4bit`: probe and chat pass; real-model demo recorded. The calculation demo defaults to this endpoint.
- **Ollama is not required.** The client is OpenAI-compatible; Ollama is only an optional adapter/test target.
- **Ollama** `:11434`, `qwen2.5:3b`: the model is listed but the blob is missing; chat returns 404 until `ollama pull qwen2.5:3b`.
- Qwen3-class reasoning is disabled by default (`enable_thinking: false`) so the answer is the message content.
- Earlier “MLX does not work” causes, all fixed: 5s test-runner timeout, Qwen3 reasoning with `content:null`, the demo page ignoring `?scenario=stale`, and the UI defaulting to Ollama’s port.

## 8. Acceptance tests

1. Fresh macOS and Windows install → local model running in **under 10 minutes** on a normal connection, no terminal.
2. Checksum verified; partial download never loads.
3. Offline after download: local chat, extraction, and one tool call work.
4. Routing honours the setting; no silent cloud call.
5. Removing the model does not delete recipes, runs, or audit data.
6. Updating the model keeps recipes and run history.
7. Licence and attribution visible in About → Licences.
8. A 16 GB Windows laptop can complete the five pilot tasks with the recommended pack (or clearly says why not).

---

## 9. Decisions

1. **Default pack:** Essential on 8 GB, Professional on 16 GB+, Power opt-in. Confirm after benchmarking.
2. **Runtime:** llama.cpp first; MLX on Apple Silicon later; Ollama optional.
3. **Model family:** pick one Apache-2.0/MIT family for v1; add a second only if evals justify it.
4. **Download host:** Hugging Face pinned revision vs Yoraito CDN; decide for reliability and privacy.
5. **Offline installer:** build for air-gapped firms? Recommend yes for the design partner pilot if their network blocks downloads.
6. **Bundling:** do not bundle weights in the base installer; offer a separate offline installer.

## Small-model profile (optional, off by default)

Small local models (for example `qwen2.5:3b` on CPU) often fail to pick the right
tool when OpenCode's built-in tools (shell, file edit, web, sub-agents) are sent
alongside the finance tools. In testing, with the built-ins on the model called a
finance tool in 1 of 3 runs; every run that finished with them off called it
correctly (6 of 6, but 10 of 16 runs timed out for a reason not yet found).

Set `YORAITO_SMALL_MODEL_PROFILE=1` before starting YoraitoWork to turn the
built-in tools off for the main agent. It applies only to the YoraitoWork build.
It also removes shell, file-editing and web access from the agent, so leave it off
when using a larger model that handles the full tool set.
