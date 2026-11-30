export type FinanceRole = "admin" | "preparer" | "reviewer" | "auditor";
export declare const FINANCE_ROLES: readonly FinanceRole[];
export declare const CONNECTOR_IDS: readonly string[];

export interface FinanceSecretBox {
  encrypt(text: string): Promise<Uint8Array> | Uint8Array;
  decrypt(bytes: Uint8Array): Promise<string> | string;
}

export interface FinanceSidecarSpec {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
}

export interface FinanceWorkbenchHost {
  /** The finance data folder (the desktop's is <userData>/finance). */
  root: string;
  secrets: FinanceSecretBox;
  /** Added to encrypted file names so a store written by another host is never touched (".web"). */
  secretsTag?: string;
  sidecar(): FinanceSidecarSpec;
  serverPath?: string;
  callTool(spec: FinanceSidecarSpec, tool: string, args: Record<string, unknown>): Promise<unknown>;
  username?(): string;
  openExternal?(url: string): Promise<void> | void;
  revealPath?(path: string): void;
  /** When set, run outputs may only be read from inside these folders. */
  artifactRoots?(): string[];
  notify?(message: { title: string; body: string }): void;
  env?: Record<string, string | undefined>;
  /** The fetch used for provider token exchanges (tests pass a fake). */
  fetch?: typeof fetch;
}

export interface FinanceWorkbench {
  root: string;
  commands: Record<string, (...args: unknown[]) => unknown>;
  dispatch(command: string, args?: unknown[]): Promise<unknown>;
  clientEnv(clientId?: string): Promise<Record<string, string>>;
  financeConnectorOAuth(id: string, openExternal?: (url: string) => Promise<void> | void): Promise<unknown>;
  /** Sign-in that returns to `redirectUri` (the server's public address) instead of a loopback listener. */
  startConnectorOAuthRedirect(id: string, redirectUri: string): Promise<{
    url: string;
    state: string;
    finish(params: Record<string, string>): Promise<unknown>;
  }>;
  startBackground(): Promise<unknown>;
  stopBackground(): void;
}

export declare function createFinanceWorkbench(host: FinanceWorkbenchHost): FinanceWorkbench;
export declare function createKeyFileSecretBox(options?: { keyFile?: string; keyBase64?: string }): FinanceSecretBox;

export interface FinanceClientRegistry {
  list(): Promise<{ activeId: string; clients: Array<Record<string, unknown>> }>;
  active(): Promise<Record<string, unknown>>;
  create(input: { id?: string; name?: string; baseCurrency?: string }): Promise<Record<string, unknown>>;
  setActive(id: string): Promise<Record<string, unknown>>;
  activeId(): Promise<string>;
  env(id?: string): Promise<Record<string, string>>;
}
export declare function createClientRegistry(root: string): FinanceClientRegistry;

export declare function startFlowScheduler(options: {
  dir: string;
  run: (schedule: Record<string, unknown>) => Promise<unknown>;
  notify?: (message: { title: string; body: string }) => void;
  now?: () => Date;
}): { list(): Promise<unknown[]>; save(schedule: unknown): Promise<unknown>; remove(id: string): Promise<void>; tick(): Promise<unknown[]>; stop(): void };

export declare function startSourceWatcher(options: {
  dir: string;
  run: (watch: Record<string, unknown>, change: { path: string; filename?: string; detectedAt: string }) => Promise<unknown>;
  notify?: (message: { title: string; body: string }) => void;
  debounceMs?: number;
  logger?: Pick<Console, "error" | "warn" | "log">;
}): { list(): Promise<unknown[]>; save(watch: unknown): Promise<unknown>; remove(id: string): Promise<unknown>; restart(): Promise<unknown>; stop(): void };
