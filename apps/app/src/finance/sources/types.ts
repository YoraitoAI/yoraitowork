export type SourceKind = "local" | "cloud" | "email" | "erp";

export type SourceDescriptor = {
  id: string;
  label: string;
  kind: SourceKind;
  canRead: boolean;
  canWrite: boolean;
  canSync: boolean;
  localOnly: boolean;
};

export type SourceItem = {
  connectionId: string;
  scopeId: string;
  itemId: string;
  path: string;
  contentHash: string;
  mimeType?: string;
  size?: number;
  modifiedAt?: string;
  localPath?: string;
  snapshotId?: string;
};

export type SourceSyncState = {
  connectionId: string;
  scopeId: string;
  cursor?: string;
  lastSyncAt?: string;
  status: "idle" | "running" | "ok" | "failed";
  error?: string;
  items: Record<string, SourceItem>;
};

export type SourceSyncResult = {
  connectionId: string;
  scopeId: string;
  items: SourceItem[];
  added: SourceItem[];
  changed: SourceItem[];
  unchanged: number;
  removed: SourceItem[];
  skipped: Array<{ path: string; reason: string }>;
  state: SourceSyncState;
};

export interface SourceSyncStore {
  get(connectionId: string, scopeId: string): Promise<SourceSyncState | null>;
  save(state: SourceSyncState): Promise<SourceSyncState>;
  list(): Promise<SourceSyncState[]>;
}
