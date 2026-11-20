import { z } from "zod";

import { buildZip, utf8Bytes } from "@openwork/workbook";
import { sha256 } from "../hash";
import { defineFinanceTool, type FinanceTool, type FinanceToolRegistry } from "../tools/registry";
import { flowApprovalSchema, flowDefinitionSchema, flowInputsSchema, flowRunManifestSchema, flowRunResultSchema, flowRunStateSchema, type FlowDefinition } from "./schema";
import { hashFlow, resumeFlow, runFlow, validateNewFlow } from "./runner";
import { MemoryFlowApprovalStore, type FlowApprovalStore } from "./approvals";
import { draftFlowWithLocalModel } from "./local-author";
import { verifyDecision } from "../actor/signature";
import { actorFromEnv } from "../actor";
import { signPackPayload, type PackSignature, type PackSignedPayload } from "../actor/pack-signature";
import { patchStepInput } from "./authoring";
import type { FlowLedger } from "./ledger";
import type { FlowReplayStore } from "./replay";
import { MemoryFlowDraftStore, MemoryFlowRunStateStore, MemoryFlowRunStore, MemoryFlowStore, type FlowDraftStore, type FlowRunStateStore, type FlowRunStore, type FlowStore } from "./store";

type SignatureCheck = "none" | "verified" | "invalid" | "unverifiable";

const SIGNATURE_NOTE = "These approvals are signed, but the signing key is not available to this process, so the signatures could not be checked here. That is not a failed check. The app, which holds the key, can verify them.";

/**
 * Check the signatures on approval decisions. A signature is checkable only by a process that holds the key. Without the
 * key the honest answer is "could not check", never "failed": reporting a genuine signature as failed warns an auditor
 * about a problem that does not exist and hides one that does.
 */
async function checkApprovalSignatures(
  signedApprovals: Array<{ payloadHash: string; approvedById?: string; approvedBy?: string; approvedRole?: string; approvedAt?: string; decisionSignature?: string }>,
  key: string | undefined,
): Promise<SignatureCheck> {
  if (signedApprovals.length === 0) return "none";
  if (!key) return "unverifiable";
  const results = await Promise.all(signedApprovals.map((approval) => verifyDecision(key, {
    approval: approval.payloadHash,
    actorId: approval.approvedById ?? approval.approvedBy ?? "",
    role: approval.approvedRole ?? "reviewer",
    at: approval.approvedAt ?? "",
    decision: "approved",
  }, approval.decisionSignature ?? "")));
  return results.every(Boolean) ? "verified" : "invalid";
}

// The version a freeze would save and the hash it would store. The version is part of what is hashed, so the hash
// is taken after the version is set. finance.flow.draft uses the same function, so the hash it shows for review is
// the hash freeze stores. Unchanged since the latest version (also when that version was saved with such a hash):
// keep its number. Changed: a new version.
async function plannedFreeze(flow: FlowDefinition, latest: FlowDefinition | null): Promise<{ version: number; hash: string }> {
  const unchanged = latest !== null && (latest.frozenHash === await hashFlow({ ...flow, version: latest.version })
    || latest.frozenHash === await hashFlow(flow));
  const version = !latest ? flow.version : unchanged ? latest.version : Math.max(flow.version, latest.version + 1);
  return { version, hash: await hashFlow({ ...flow, version }) };
}

export function createFlowTools(
  registry: FinanceToolRegistry,
  options: {
    flowStore?: FlowStore;
    runStore?: FlowRunStore;
    stateStore?: FlowRunStateStore;
    approvals?: FlowApprovalStore;
    ledger?: FlowLedger;
    replay?: FlowReplayStore;
    draftStore?: FlowDraftStore;
  } = {},
) {
  const flowStore = options.flowStore ?? new MemoryFlowStore();
  const runStore = options.runStore ?? new MemoryFlowRunStore();
  const stateStore = options.stateStore ?? new MemoryFlowRunStateStore();
  const draftStore = options.draftStore ?? new MemoryFlowDraftStore();
  const approvalsStore = options.approvals ?? new MemoryFlowApprovalStore();

  const freeze = defineFinanceTool({
    name: "finance.flow.freeze",
    title: "Freeze a finance flow",
    description: "Validate and persist a versioned flow. Freezing pins the exact steps, parameters, SQL references, and checks. Check the flow with finance.flow.draft first; the same rules apply, and a flow that breaks one is refused with the reason. Freezing a change to a flow that is already frozen is not saved at once: the result is status pending_approval with an approvalId. A person approves it with finance.flow.approve (their own name, never the agent's), and then the same flow is frozen again with that approvalId.",
    category: "workflow",
    sideEffect: "artifact",
    exposure: "flow",
    inputSchema: z.object({ flow: flowDefinitionSchema, save: z.boolean().optional(), approvalId: z.string().optional() }),
    outputSchema: z.object({
      id: z.string(), version: z.number(), hash: z.string(),
      /** "pending_approval": the change was not saved; a person approves approvalId and the same flow is frozen again with it. */
      status: z.enum(["frozen", "pending_approval"]).optional(),
      approvalId: z.string().optional(),
    }),
    async run(input) {
      const errors = validateNewFlow(input.flow, registry);
      if (errors.length) throw new Error(errors.join("\n"));
      const latest = await flowStore.get(input.flow.id);
      const { version, hash } = await plannedFreeze(input.flow, latest);
      // A change to a flow that is already frozen is a new version that runs in place of the old one, so a person
      // approves it first. The approval names the flow, its version and its hash, and only that exact flow is saved.
      const changes = latest !== null && version !== latest.version;
      if (changes) {
        const payload = { flowId: input.flow.id, version, hash, previousVersion: latest.version, previousHash: latest.frozenHash ?? "" };
        if (!input.approvalId) {
          const pending = await approvalsStore.create({
            runId: `freeze:${input.flow.id}`, stepId: "freeze", action: "freeze_flow",
            summary: `Freeze ${input.flow.name} as version ${version} (now version ${latest.version}).`,
            payload, proposedBy: "agent", flow: { id: input.flow.id, version, hash },
          });
          return { id: input.flow.id, version, hash, status: "pending_approval" as const, approvalId: pending.id };
        }
        const approval = await approvalsStore.get(input.approvalId);
        if (!approval) throw new Error(`Unknown approval: ${input.approvalId}`);
        if (approval.status !== "approved") throw new Error(`Approval ${input.approvalId} is ${approval.status}. A person has to approve it before this version is frozen.`);
        if (approval.stepId !== "freeze" || approval.flow?.id !== input.flow.id || approval.flow.hash !== hash || approval.flow.version !== version) {
          throw new Error(`Approval ${input.approvalId} was given for a different flow or version than the one being frozen (${input.flow.id} version ${version}, ${hash.slice(0, 12)}). Freeze again to ask for a new approval.`);
        }
      }
      const frozen: FlowDefinition = { ...input.flow, version, frozenHash: hash };
      await flowStore.save(frozen);
      await draftStore.delete(frozen.id);
      if (changes) await options.ledger?.append({ actor: actorFromEnv(), runId: `freeze:${frozen.id}`, type: "flow.frozen", data: { flowId: frozen.id, version, hash, approvalId: input.approvalId } });
      return { id: frozen.id, version: frozen.version, hash, status: "frozen" as const };
    },
  });


  const draft = defineFinanceTool({
    name: "finance.flow.draft",
    title: "Draft a finance flow",
    description: "Validate a proposed flow without saving or running it. Returns field errors and the would-be frozen hash for review. Use this to check a flow; do not run a flow to test it. A flow repeats every period, so: give tables neutral names (bank_statement, not bank_2026_09); take files, report paths and periods from inputs ({{inputs.name}}); pass the loading step's snapshot on with {{steps.<stepId>.snapshotId}} and never write a snapshot id; read a value from an earlier step with {{steps.<stepId>.field}} or {{steps.<stepId>.rows.0.column}}; name the heading row instead of \"auto\"; add a data.contract step for each loaded table; put an approval on every write step; and make the flow output exactly steps.<stepId>. A deliberate pinned snapshot, or a fixed table named with a year and month (for example a prior-year comparison), needs an entry in the flow's exceptions (rule snapshot_literal, period_in_table_name or period_in_sql, the stepId, a reason, and the approver's name). The user must give that reason and name; do not invent one.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({ flow: flowDefinitionSchema, save: z.boolean().optional() }),
    outputSchema: z.object({
      ok: z.boolean(),
      errors: z.array(z.string()),
      hash: z.string(),
    }),
    async run(input) {
      const errors = validateNewFlow(input.flow, registry);
      if (errors.length === 0 && input.save !== false) await draftStore.save(input.flow);
      return { ok: errors.length === 0, errors, hash: (await plannedFreeze(input.flow, await flowStore.get(input.flow.id))).hash };
    },
  });

  const list = defineFinanceTool({
    name: "finance.flow.list",
    title: "List finance flows",
    description: "List the latest frozen version of every finance flow available to this workspace.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({}),
    outputSchema: z.array(flowDefinitionSchema),
    async run() {
      return flowStore.list();
    },
  });

  const get = defineFinanceTool({
    name: "finance.flow.get",
    title: "Get a finance flow",
    description: "Read a frozen flow by id and optional version.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({ id: z.string().min(1), version: z.number().int().positive().optional() }),
    outputSchema: flowDefinitionSchema.nullable(),
    async run(input) {
      return flowStore.get(input.id, input.version);
    },
  });

  const run = defineFinanceTool({
    name: "finance.flow.run",
    title: "Run a finance flow",
    description: "Run a frozen flow against inputs. Deterministic operations execute in dependency order and return a run manifest.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({ flow: flowDefinitionSchema, inputs: flowInputsSchema.default({}) }),
    outputSchema: flowRunResultSchema,
    async run(input) {
      return runFlow(input.flow, input.inputs, { tools: registry, runStore, stateStore, approvals: approvalsStore, ledger: options.ledger, replay: options.replay });
    },
  });

  const runStored = defineFinanceTool({
    name: "finance.flow.run_stored",
    title: "Run a saved finance flow",
    description: "Load a frozen flow by id and run it with new inputs. New periods reuse the same steps and checks.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({
      id: z.string().min(1),
      version: z.number().int().positive().optional(),
      inputs: flowInputsSchema.default({}),
    }),
    outputSchema: flowRunResultSchema,
    async run(input) {
      const flow = await flowStore.get(input.id, input.version);
      if (!flow) throw new Error(`Unknown flow: ${input.id}`);
      return runFlow(flow, input.inputs, { tools: registry, runStore, stateStore, approvals: approvalsStore, ledger: options.ledger, replay: options.replay });
    },
  });

  const resume = defineFinanceTool({
    name: "finance.flow.resume",
    title: "Resume a paused finance flow",
    description: "Resume a flow paused at an approval gate after the approval was made by a second actor.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({
      runId: z.string().min(1),
      approvalId: z.string().min(1),
    }),
    outputSchema: flowRunResultSchema,
    async run(input) {
      const state = await stateStore.get(input.runId);
      if (!state) throw new Error(`Unknown paused run: ${input.runId}`);
      return resumeFlow(state, input.approvalId, { tools: registry, runStore, stateStore, approvals: approvalsStore, ledger: options.ledger, replay: options.replay });
    },
  });

  const runs = defineFinanceTool({
    name: "finance.flow.runs",
    title: "List finance flow runs",
    description: "List completed or failed run manifests, optionally for one flow.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({ flowId: z.string().min(1).optional() }),
    outputSchema: z.array(flowRunManifestSchema),
    async run(input) {
      return runStore.list(input.flowId);
    },
  });

  const runGet = defineFinanceTool({
    name: "finance.flow.run_get",
    title: "Read a finance flow run",
    description: "Read a run manifest and its step receipts by run id.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({ runId: z.string().min(1) }),
    outputSchema: flowRunManifestSchema.nullable(),
    async run(input) {
      return runStore.get(input.runId);
    },
  });

  const approvals = defineFinanceTool({
    name: "finance.flow.approvals",
    title: "List finance flow approvals",
    description: "List payload-bound approvals, optionally for one run.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({ runId: z.string().min(1).optional() }),
    outputSchema: z.array(flowApprovalSchema),
    async run(input) {
      return approvalsStore.list(input.runId);
    },
  });

  const runState = defineFinanceTool({
    name: "finance.flow.run_state",
    title: "Read a paused finance flow",
    description: "Read the persisted state of a paused run, including the pending approval step.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({ runId: z.string().min(1) }),
    outputSchema: flowRunStateSchema.nullable(),
    async run(input) {
      return stateStore.get(input.runId);
    },
  });


  const approve = defineFinanceTool({
    name: "finance.flow.approve",
    title: "Approve a paused finance flow",
    description: "Record a local human approval for the exact payload of a paused flow run. Never call without the user's explicit approval and their approver name.",
    category: "workflow",
    sideEffect: "write",
    exposure: "internal",
    inputSchema: z.object({
      approvalId: z.string().min(1),
      approver: z.string().min(1),
    }),
    outputSchema: flowApprovalSchema,
    async run(input) {
      const approval = await approvalsStore.approve(input.approvalId, input.approver);
      await options.ledger?.append({ actor: actorFromEnv(), runId: approval.runId, type: "approval.approved", data: { approvalId: approval.id, stepId: approval.stepId, payloadHash: approval.payloadHash, approver: input.approver } });
      return approval;
    },
  });


  const evidence = defineFinanceTool({
    name: "finance.flow.evidence",
    title: "Read a flow evidence pack",
    description: "Return the run manifest, approvals, and hash-chained ledger events for a completed or paused run.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({ runId: z.string().min(1) }),
    outputSchema: z.object({
      run: flowRunManifestSchema.nullable(),
      approvals: z.array(flowApprovalSchema),
      ledger: z.array(z.unknown()),
      verified: z.boolean(),
    }),
    async run(input) {
      const run = await runStore.get(input.runId);
      const approvals = await approvalsStore.list(input.runId);
      // The pack carries the ledger from the start up to this run's closing event, not just this run's events:
      // the hash chain only verifies when the events are contiguous, so a per-run slice could never be checked offline.
      const allEvents = await options.ledger?.read() ?? [];
      const lastOfRun = allEvents.reduce((last, event, index) => event.runId === input.runId ? index : last, -1);
      const ledger = lastOfRun < 0 ? [] : allEvents.slice(0, lastOfRun + 1);
      const verified = options.ledger ? (await options.ledger.verify()).ok : false;
      return { run, approvals, ledger, verified };
    },
  });

  const verify = defineFinanceTool({
    name: "finance.flow.verify",
    title: "Verify the flow ledger",
    description: "Verify the full hash chain of flow and approval events.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({}),
    outputSchema: z.object({
      ok: z.boolean(),
      error: z.string().optional(),
      events: z.number().int().nonnegative(),
      approvals: z.number().int().nonnegative().optional(),
      signed: z.number().int().nonnegative().optional(),
      signaturesOk: z.boolean().optional(),
      /** "verified" and "invalid" need the signing key; without it the signatures are "unverifiable", which is not a failure. */
      signatureCheck: z.enum(["verified", "invalid", "unverifiable"]).optional(),
      signatureNote: z.string().optional(),
    }),
    async run() {
      if (!options.ledger) return { ok: false, error: "No ledger is configured.", events: 0 };
      const result = await options.ledger.verify();
      const events = (await options.ledger.read()).length;
      const approvals = await options.approvals?.list() ?? [];
      const signedApprovals = approvals.filter((approval) => approval.decisionSignature);
      const check = await checkApprovalSignatures(signedApprovals, process.env.YORAITO_ACTOR_SIGNING_KEY?.trim());
      return {
        ...result, events, approvals: approvals.length, signed: signedApprovals.length,
        ...(check === "verified" ? { signaturesOk: true, signatureCheck: check } : {}),
        ...(check === "invalid" ? { signaturesOk: false, signatureCheck: check } : {}),
        ...(check === "unverifiable" ? { signatureCheck: check, signatureNote: SIGNATURE_NOTE } : {}),
      };
    },
  });


  const evidenceExport = defineFinanceTool({
    name: "finance.flow.evidence_export",
    title: "Export a flow evidence pack",
    description: "Write the run manifest, approvals, ledger events, and chain verification to a JSON evidence pack.",
    category: "workflow",
    sideEffect: "artifact",
    exposure: "agent",
    inputSchema: z.object({
      runId: z.string().min(1),
      path: z.string().min(1),
      format: z.enum(["json", "zip", "pdf"]).optional(),
    }),
    outputSchema: z.object({
      path: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().nonnegative(),
      events: z.number().int().nonnegative(),
    }),
    async run(input) {
      const run = await runStore.get(input.runId);
      if (!run) throw new Error(`Unknown run: ${input.runId}`);
      const approvals = await approvalsStore.list(input.runId);
      // The pack carries the ledger from the start up to this run's closing event, not just this run's events:
      // the hash chain only verifies when the events are contiguous, so a per-run slice could never be checked offline.
      const allEvents = await options.ledger?.read() ?? [];
      const lastOfRun = allEvents.reduce((last, event, index) => event.runId === input.runId ? index : last, -1);
      const ledger = lastOfRun < 0 ? [] : allEvents.slice(0, lastOfRun + 1);
      const ledgerVerification = options.ledger ? await options.ledger.verify() : { ok: false, error: "No ledger is configured." };
      const signedApprovals = approvals.filter((approval) => approval.decisionSignature);
      const signatureCheck = await checkApprovalSignatures(signedApprovals, process.env.YORAITO_ACTOR_SIGNING_KEY?.trim());
      // ok is true or false only when the signatures could actually be checked; otherwise null, with the reason.
      const signatureVerification = {
        signed: signedApprovals.length,
        ok: signatureCheck === "verified" ? true : signatureCheck === "invalid" ? false : null,
        ...(signatureCheck === "unverifiable" ? { check: signatureCheck, note: SIGNATURE_NOTE } : {}),
      };
      const verification = { ...ledgerVerification, signatureVerification };
      const lineage = run.dataEvidence ?? [];
      // Sign the run, the manifest hash and the ledger as it ended, so a forger who rewrites both the manifest and the
      // whole hash chain still cannot produce a valid pack. Signing is on when the desktop provides a key folder.
      const signingDir = process.env.YORAITO_PACK_SIGNING_KEY_DIR?.trim();
      let signature: PackSignature | undefined;
      if (signingDir) {
        const closing = [...ledger].reverse().find((event) => event.runId === input.runId && (event.type === "run.completed" || event.type === "run.failed"));
        const payload: PackSignedPayload = { v: 1, runId: run.runId, runHash: run.runHash, ledger: run.ledger ?? null, closingEventHash: closing?.hash ?? null };
        signature = await signPackPayload(signingDir, payload);
      }
      const pack = { schemaVersion: 1, exportedAt: new Date().toISOString(), run, lineage, approvals, ledger, verification, ...(signature ? { signature } : {}) };
      const format = input.format ?? (input.path.toLowerCase().endsWith(".zip") ? "zip" : input.path.toLowerCase().endsWith(".pdf") ? "pdf" : "json");
      let encoded: Uint8Array;
      if (format === "zip") {
        const { existsSync } = await import("node:fs");
        const { readFile } = await import("node:fs/promises");
        const { basename } = await import("node:path");
        const paths = new Set<string>();
        const collect = (value: unknown, key = "") => {
          if (typeof value === "string" && (key === "screenshots" || key.endsWith("_screenshots")) && existsSync(value)) paths.add(value);
          else if (Array.isArray(value)) value.forEach((entry) => collect(entry, key));
          else if (value && typeof value === "object") for (const [entryKey, entry] of Object.entries(value)) collect(entry, entryKey);
        };
        collect(run.outputs);
        collect(run.steps.map((step) => step.output));
        const screenshots = await Promise.all([...paths].map(async (file, index) => ({ name: `screenshots/${String(index + 1).padStart(2, "0")}-${basename(file)}`, data: new Uint8Array(await readFile(file)) })));
        encoded = await buildZip([
          { name: "manifest.json", data: utf8Bytes(JSON.stringify(run, null, 2)) },
          { name: "lineage.json", data: utf8Bytes(JSON.stringify(lineage, null, 2)) },
          { name: "approvals.json", data: utf8Bytes(JSON.stringify(approvals, null, 2)) },
          { name: "ledger.jsonl", data: utf8Bytes(ledger.map((event) => JSON.stringify(event)).join("\n") + "\n") },
          { name: "verification.json", data: utf8Bytes(JSON.stringify(verification, null, 2)) },
          ...(signature ? [{ name: "signature.json", data: utf8Bytes(JSON.stringify(signature, null, 2)) }] : []),
          ...screenshots,
        ]);
      } else if (format === "pdf") {
        const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
        const pdf = await PDFDocument.create();
        const font = await pdf.embedFont(StandardFonts.Helvetica);
        const mono = await pdf.embedFont(StandardFonts.Courier);
        const lines = [
          "Yoraito flow evidence pack",
          `Run: ${run.runId}`,
          `Flow: ${run.flowId} v${run.flowVersion}`,
          `Run hash: ${run.runHash}`,
          `Ledger verified: ${String(ledgerVerification.ok)}`,
          ...(signature ? [`Signed: ed25519, key ${signature.keyId}`] : ["Signed: no (no signing key configured)"]),
          `Approvals signed: ${signatureVerification.signed}; signatures verified: ${String(signatureVerification.ok)}`,
          "",
          "Steps:",
          ...run.steps.map((step) => `${step.stepId}  ${step.op}  ${step.mode}  ${step.outputHash}`),
          "",
          "Data lineage:",
          ...lineage.map((entry) => `${entry.stepId}  ${entry.snapshotId}  ${entry.rowLineage.granularity}  ${entry.queryHash}`),
          "",
          "Approvals:",
          ...approvals.map((approval) => `${approval.id}  ${approval.status}  ${approval.action}  ${approval.payloadHash}`),
          "",
          "Ledger events:",
          ...ledger.map((event) => `${event.seq}  ${event.type}  ${event.hash}`),
        ];
        let page = pdf.addPage();
        let y = page.getHeight() - 48;
        for (const line of lines) {
          if (y < 48) { page = pdf.addPage(); y = page.getHeight() - 48; }
          page.drawText(line.slice(0, 100), { x: 48, y, size: 9, font: line.startsWith("Run:") || line.startsWith("Flow:") ? font : mono, color: rgb(0.05, 0.12, 0.24) });
          y -= 13;
        }
        encoded = await pdf.save();
      } else {
        encoded = new TextEncoder().encode(JSON.stringify(pack, null, 2));
      }
      const { mkdir, writeFile } = await import("node:fs/promises");
      const { dirname } = await import("node:path");
      await mkdir(dirname(input.path), { recursive: true });
      await writeFile(input.path, encoded);
      return { path: input.path, sha256: await sha256(Array.from(encoded)), bytes: encoded.byteLength, events: ledger.length };
    },
  });



  const localDraft = defineFinanceTool({
    name: "finance.flow.local_draft",
    title: "Draft a flow with a local model",
    description: "Ask a local OpenAI-compatible model for a compact flow draft, validate it, and return it without saving. No cloud fallback.",
    category: "workflow",
    sideEffect: "network",
    exposure: "agent",
    inputSchema: z.object({
      description: z.string().min(1).max(8_000),
      inputs: z.array(z.string().min(1)).max(40).optional(),
      baseUrl: z.string().min(1).optional(),
      model: z.string().min(1).optional(),
      timeoutMs: z.number().int().positive().max(600_000).optional(),
    }),
    outputSchema: z.object({ flow: flowDefinitionSchema, raw: z.string() }),
    async run(input) {
      const result = await draftFlowWithLocalModel({
        description: input.description,
        inputs: input.inputs,
        config: {
          baseUrl: input.baseUrl || process.env.YORAITO_LOCAL_MODEL_BASE_URL?.trim() || "http://127.0.0.1:11434",
          model: input.model || process.env.YORAITO_LOCAL_MODEL?.trim() || "qwen2.5:3b",
          thinking: "off",
          maxTokens: 2_000,
          ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
        },
        tools: registry,
      });
      return result;
    },
  });

  const repair = defineFinanceTool({
    name: "finance.flow.repair",
    title: "Draft a repaired flow",
    description: "Apply a step patch to a flow as a new draft version. The repaired flow is saved for review, not run.",
    category: "workflow",
    sideEffect: "artifact",
    exposure: "flow",
    inputSchema: z.object({
      flow: flowDefinitionSchema,
      stepId: z.string().min(1),
      patch: z.record(z.string(), z.unknown()),
      save: z.boolean().optional(),
    }),
    outputSchema: z.object({
      flow: flowDefinitionSchema,
      errors: z.array(z.string()),
      hash: z.string(),
    }),
    async run(input) {
      const repaired = patchStepInput({ ...input.flow, version: input.flow.version + 1 }, input.stepId, input.patch);
      const errors = validateNewFlow(repaired, registry);
      if (errors.length === 0 && input.save !== false) await draftStore.save(repaired);
      return { flow: repaired, errors, hash: await hashFlow(repaired) };
    },
  });

  const drafts = defineFinanceTool({
    name: "finance.flow.drafts",
    title: "List flow drafts",
    description: "List agent-created flow drafts waiting for review and freezing.",
    category: "workflow",
    sideEffect: "read",
    exposure: "flow",
    inputSchema: z.object({}),
    outputSchema: z.array(flowDefinitionSchema),
    async run() { return draftStore.list(); },
  });

  return [draft, localDraft, repair, drafts, freeze, list, get, run, runStored, resume, approve, runs, runGet, approvals, runState, evidence, evidenceExport, verify] satisfies FinanceTool[];
}
