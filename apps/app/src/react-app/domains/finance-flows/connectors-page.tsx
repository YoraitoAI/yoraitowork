import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { desktopBridge } from "@/app/lib/desktop";
import { connectorDefinitions, type ConnectorDefinition } from "@/finance/connectors/credentials";
import { connectorSetup } from "@/finance/connectors/setup-steps";
import { plainErrorMessage } from "@/finance/journal/form-model";

type ConnectorStatus = {
  id: string;
  configured: boolean;
  values: Record<string, string | boolean>;
  secrets: Record<string, boolean>;
};

type Capability = {
  id: string;
  label: string;
  kind: "operation" | "connector" | "source" | "document" | "runtime";
  description: string;
  canOcr: boolean;
  configured: boolean;
  localOnly: boolean;
};

type Health = { ok: boolean; latencyMs: number; error?: string; code?: string };
type Draft = Record<string, string | boolean>;

/**
 * Connectors: the systems a client's books live in (QuickBooks Online, Gusto, Plaid, Avalara, Tally, Business Central,
 * Google, Microsoft), each with how to set it up, and the data sources this computer can read. It used to sit inside
 * Flows under "Connectors and credentials"; the same saving, browser sign-in, Check and Remove are kept.
 */
export function ConnectorsPage({ onOpenFlows }: { onOpenFlows?: () => void }) {
  const [connectors, setConnectors] = useState<ConnectorStatus[]>([]);
  const [sources, setSources] = useState<Capability[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [health, setHealth] = useState<Record<string, Health>>({});
  const [busy, setBusy] = useState("");
  // The connector whose sign-in page is open in the browser. Nothing tells the app when that page is closed or stops
  // on an error, so the person can always cancel the wait.
  const [signingIn, setSigningIn] = useState("");
  const signInCancelled = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [list, capabilities] = await Promise.all([desktopBridge.financeConnectorList(), desktopBridge.financeCapabilityList()]);
      setConnectors(Array.isArray(list) ? list as ConnectorStatus[] : []);
      const all = Array.isArray(capabilities) ? capabilities as Capability[] : [];
      setSources(all.filter((capability) => capability.kind === "source" || capability.canOcr));
    } catch (nextError) { setError(plainErrorMessage(nextError)); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (id: string, label: string, work: () => Promise<string | void>) => {
    setBusy(id); setError(""); setMessage("");
    try {
      const done = await work();
      if (done) setMessage(done);
      await load();
    } catch (nextError) { setError(`${label}: ${plainErrorMessage(nextError)}`); }
    finally { setBusy(""); }
  };

  const setField = (id: string, key: string, value: string | boolean) =>
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? {}), [key]: value } }));

  const save = (definition: ConnectorDefinition) => act(definition.id, definition.label, async () => {
    await desktopBridge.financeConnectorSave(definition.id, drafts[definition.id] ?? {});
    setDrafts((current) => { const next = { ...current }; delete next[definition.id]; return next; });
    return `${definition.label} saved.`;
  });

  // The app keys typed here go to the sign-in itself: saving first is refused until the sign-in has produced the login.
  const connect = (definition: ConnectorDefinition) => act(definition.id, definition.label, async () => {
    const draft = drafts[definition.id] ?? {};
    const app = { clientId: typeof draft.clientId === "string" ? draft.clientId : undefined,
      clientSecret: typeof draft.clientSecret === "string" ? draft.clientSecret : undefined };
    signInCancelled.current = false;
    setSigningIn(definition.id);
    try {
      await desktopBridge.financeConnectorOAuth(definition.id, app);
    } catch (signInError) {
      if (signInCancelled.current) return `${definition.label} sign-in cancelled.`;
      throw signInError;
    } finally { setSigningIn(""); }
    setDrafts((current) => { const next = { ...current }; delete next[definition.id]; return next; });
    return `${definition.label} is connected.`;
  });

  const cancelSignIn = async (definition: ConnectorDefinition) => {
    signInCancelled.current = true;
    try { await desktopBridge.financeConnectorOAuthCancel(definition.id); }
    catch (nextError) { signInCancelled.current = false; setError(`${definition.label}: ${plainErrorMessage(nextError)}`); }
  };

  const check = (definition: ConnectorDefinition) => act(definition.id, definition.label, async () => {
    const result = await desktopBridge.financeConnectorHealth(definition.id) as Health;
    setHealth((current) => ({ ...current, [definition.id]: result }));
  });

  const remove = (definition: ConnectorDefinition) => act(definition.id, definition.label, async () => {
    await desktopBridge.financeConnectorDelete(definition.id);
    setHealth((current) => { const next = { ...current }; delete next[definition.id]; return next; });
    return `${definition.label} removed from this computer.`;
  });

  const connected = connectors.filter((entry) => entry.configured).length;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-y-8 px-6 py-8" data-connectors-page>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground" data-connectors-count>{connected} of {connectorDefinitions.length} connected</p>
          <Button size="sm" variant="ghost" className="h-7" disabled={Boolean(busy)} onClick={() => void load()}><RefreshCw className="size-3.5" /> Refresh</Button>
        </div>
        <p className="max-w-[65ch] text-sm text-muted-foreground">
          Connect the systems your clients' books live in, so flows and the assistant can read them. Keys and sign-ins are
          stored on this computer in the operating system's secure storage. They are never shown again here or sent to the AI model.
        </p>
        {onOpenFlows ? <p className="text-sm text-muted-foreground">Flows use these connections. <button type="button" className="underline underline-offset-2" onClick={onOpenFlows}>Open Flows</button></p> : null}
      </header>

      {message ? <p className="text-sm" role="status">{message}</p> : null}
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}

      <section className="space-y-3" aria-labelledby="connectors-heading">
        <h2 id="connectors-heading" className="text-sm font-medium">Connectors</h2>
        <div className="divide-y divide-border border-y border-border">
          {connectorDefinitions.map((definition) => {
            const status = connectors.find((entry) => entry.id === definition.id);
            const setup = connectorSetup[definition.id];
            const draft = drafts[definition.id] ?? {};
            const result = health[definition.id];
            const primaryFields = definition.fields.filter((field) => !field.advanced);
            const advancedFields = definition.fields.filter((field) => field.advanced);
            const renderField = (field: ConnectorDefinition["fields"][number]) => {
              const id = `connector-${definition.id}-${field.key}`;
              const saved = status?.values[field.key];
              const secretSaved = status?.secrets[field.key];
              if (field.kind === "boolean") {
                return (
                  <label key={field.key} htmlFor={id} className="flex items-center gap-2 text-xs">
                    <input id={id} type="checkbox" checked={Boolean(draft[field.key] ?? saved)} onChange={(event) => setField(definition.id, field.key, event.target.checked)} />
                    {field.label}
                  </label>
                );
              }
              if (field.kind === "select") {
                return (
                  <label key={field.key} htmlFor={id} className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{field.label}</span>
                    <select id={id} className="h-8 w-full rounded border border-border bg-background px-2 text-xs" value={String(draft[field.key] ?? saved ?? field.options?.[0] ?? "")} onChange={(event) => setField(definition.id, field.key, event.target.value)}>
                      {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </label>
                );
              }
              return (
                <label key={field.key} htmlFor={id} className="space-y-1 text-xs">
                  <span className="text-muted-foreground">{field.label}{field.required ? "" : " (optional)"}</span>
                  <input
                    id={id}
                    className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-[11px]"
                    type={field.kind === "secret" ? "password" : "text"}
                    autoComplete="off"
                    value={String(draft[field.key] ?? (field.kind === "secret" ? "" : saved ?? ""))}
                    placeholder={field.kind === "secret" && secretSaved ? "Saved. Type to replace it" : field.placeholder ?? ""}
                    onChange={(event) => setField(definition.id, field.key, event.target.value)}
                  />
                </label>
              );
            };
            return (
              <details key={definition.id} className="group py-3" data-connector={definition.id}>
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">{definition.label}</span>
                    <span className="block text-xs text-muted-foreground">{setup.summary}</span>
                  </span>
                  <span
                    className={status?.configured
                      ? "rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
                      : "rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"}
                    data-connector-status={status?.configured ? "connected" : "not-set-up"}
                  >
                    {status?.configured ? "Connected" : "Not set up"}
                  </span>
                </summary>
                <div className="mt-4 space-y-4">
                  <div className="space-y-2" data-connector-steps>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">How to set it up</h3>
                    <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                      {setup.steps.map((step) => <li key={step}>{step}</li>)}
                    </ol>
                    {setup.alternative ? <p className="text-xs text-muted-foreground">{setup.alternative}</p> : null}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {primaryFields.map(renderField)}
                  </div>
                  {advancedFields.length > 0 ? (
                    <details className="rounded border border-border px-3 py-2">
                      <summary className="cursor-pointer text-xs text-muted-foreground">Use your own app keys (optional)</summary>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        {advancedFields.map(renderField)}
                      </div>
                      {setup.ownAppRedirectUri ? (
                        <p className="mt-3 text-xs text-muted-foreground" data-connector-redirect-uri>
                          First add this redirect URI to your app, exactly as written: <code className="select-all font-mono text-foreground">{setup.ownAppRedirectUri}</code>
                        </p>
                      ) : null}
                    </details>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {setup.browserSignIn ? <Button size="sm" disabled={Boolean(busy)} onClick={() => void connect(definition)}>Connect with browser</Button> : null}
                    <Button size="sm" variant={setup.browserSignIn ? "outline" : "default"} disabled={Boolean(busy)} onClick={() => void save(definition)}>Save</Button>
                    {status?.configured ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void check(definition)}>Check</Button> : null}
                    {status?.configured ? <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void remove(definition)}>Remove</Button> : null}
                    {result ? (
                      <span className={result.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"} data-connector-health>
                        {result.ok ? `Reachable · ${result.latencyMs} ms` : result.error ?? result.code}
                      </span>
                    ) : null}
                  </div>
                  {signingIn === definition.id ? (
                    <div className="flex flex-wrap items-center gap-3 rounded border border-border px-3 py-2 text-xs" role="status" data-connector-signing-in>
                      <span className="max-w-[60ch]">Finish signing in to {definition.label} in your browser. This page updates when you are done. If the browser shows an error or you closed the tab, cancel and try again.</span>
                      <Button size="sm" variant="outline" onClick={() => void cancelSignIn(definition)}>Cancel sign-in</Button>
                    </div>
                  ) : null}
                </div>
              </details>
            );
          })}
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="connector-sources-heading" data-connector-sources>
        <h2 id="connector-sources-heading" className="text-sm font-medium">On this computer</h2>
        <p className="text-xs text-muted-foreground">Files and databases YoraitoWork can read here without signing in anywhere.</p>
        {sources.length === 0 ? <p className="text-sm text-muted-foreground">Nothing listed yet.</p> : (
          <div className="divide-y divide-border border-y border-border">
            {sources.map((source) => (
              <div key={source.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-capability={source.id}>
                <span className="space-y-0.5">
                  <span className="block text-sm">{source.label}</span>
                  {source.description ? <span className="block text-xs text-muted-foreground">{source.description}</span> : null}
                </span>
                <span className="text-[11px] text-muted-foreground">{source.configured ? "Ready" : "Not set up"}{source.localOnly ? " · this computer only" : ""}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
