/** @jsxImportSource react */
import { useEffect, useId, useState, type FormEvent } from "react";

import { Page, PageTitlebarRegion } from "@/components/page";
import { Button } from "@/components/ui/button";
import { resolveExtensionIconSrc } from "@/react-app/design-system/extension-icon-src";
import { readOpenworkServerSettings, writeOpenworkServerSettings } from "../../app/lib/openwork-server";
import { useBootState } from "./boot-state";

/** The server this page was served from, or the one saved in settings. */
export function yoraitoWebServerUrl(): string {
  const saved = readOpenworkServerSettings().urlOverride?.trim();
  if (saved) return saved.replace(/\/+$/, "");
  return typeof window === "undefined" ? "" : window.location.origin;
}

/**
 * Whether this server accepts the token saved in the browser. A missing or refused token is what makes the app look
 * empty, so the web version asks for it instead of showing OpenWork's welcome screen.
 */
export async function yoraitoWebTokenAccepted(): Promise<boolean> {
  const token = readOpenworkServerSettings().token?.trim();
  if (!token) return false;
  try {
    const response = await fetch(`${yoraitoWebServerUrl()}/workspaces`, { headers: { Authorization: `Bearer ${token}` } });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Sign-in for the web version of YoraitoWork when the server does not hand its token to the browser
 * (`openwork-server web --no-bootstrap-token`, which is how it should run beyond localhost). The person pastes the
 * server's client token; it is checked against the server and kept in this browser, as the bootstrap token would be.
 */
export function YoraitoWebSignIn() {
  const { markRouteReady } = useBootState();
  const inputId = useId();
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  // The boot splash stays up until the first route says it is ready; this is a terminal route.
  useEffect(() => {
    markRouteReady();
  }, [markRouteReady]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (!value) { setProblem("Paste the access token."); return; }
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch(`${yoraitoWebServerUrl()}/workspaces`, { headers: { Authorization: `Bearer ${value}` } });
      if (response.status === 401 || response.status === 403) {
        setProblem("The server did not accept this token. Check it with whoever runs the server.");
        return;
      }
      if (!response.ok) {
        setProblem(`The server answered ${response.status}. Try again in a moment.`);
        return;
      }
      writeOpenworkServerSettings({ ...readOpenworkServerSettings(), token: value });
      // Start the app again so every part of it connects with the new token.
      window.location.assign("/");
    } catch {
      setProblem("Could not reach the server. Check the address and that the server is running.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page className="min-h-dvh">
      <PageTitlebarRegion />
      <div className="flex min-h-dvh items-center justify-center px-4 py-16">
        <form
          onSubmit={(event) => void submit(event)}
          className="w-full max-w-[440px] space-y-6 rounded-2xl border border-border bg-background p-8"
          data-testid="yoraito-web-sign-in"
        >
          <div className="flex items-center gap-2.5">
            <img src={resolveExtensionIconSrc("/yoraito-mark.svg")} alt="" width={24} height={24} className="shrink-0" aria-hidden="true" />
            <span className="text-[15px] font-semibold tracking-tight text-foreground">YoraitoWork</span>
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">Sign in to this server</h1>
            <p className="text-sm leading-6 text-muted-foreground">
              Paste the server's access token. Whoever runs the server finds it in the server's start-up message, or in
              <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">web-tokens.json</code>in its data folder.
            </p>
          </div>
          <div className="space-y-2">
            <label htmlFor={inputId} className="block text-sm font-medium text-foreground">Access token</label>
            <input
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={token}
              onChange={(event) => setToken(event.target.value)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            />
            {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
          </div>
          <Button type="submit" size="lg" className="h-11 w-full" disabled={busy}>
            {busy ? "Checking…" : "Sign in"}
          </Button>
        </form>
      </div>
    </Page>
  );
}
