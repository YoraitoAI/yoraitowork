import { useCallback, useEffect, useId, useState } from "react";
import { ChevronRight, Folder } from "lucide-react";

import { Button } from "@/components/ui/button";
import { financeWebFolders, type FinanceFolderListing } from "@/app/lib/finance-web-bridge";

function lastSegment(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

/**
 * Picks a folder on the server in the web version. A browser cannot hand the server a folder (the desktop uses the
 * system dialog), so this lists the server's folders, limited to the ones the web version may use. A plain overlay,
 * like PromptDialog, so it behaves the same everywhere.
 */
export function FolderPickerDialog(props: {
  open: boolean;
  /** A title only: DESIGN.md P2 allows a title or a description, never both. */
  title: string;
  onChoose: (path: string) => void;
  onCancel: () => void;
}) {
  const { open, onCancel } = props;
  const titleId = useId();
  const [listing, setListing] = useState<FinanceFolderListing | null>(null);
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(false);

  const show = useCallback(async (path: string | null) => {
    setLoading(true);
    setProblem("");
    try {
      setListing(await financeWebFolders(path));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setListing(null);
    void show(null);
  }, [open, show]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const current = listing?.path ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" data-folder-picker onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex max-h-[80vh] w-full max-w-lg flex-col gap-3 rounded-xl border border-border bg-background p-5 shadow-xl">
        <h2 id={titleId} className="text-base font-semibold">{props.title}</h2>
        <p className="break-all font-mono text-xs text-muted-foreground" data-folder-current>{current ?? "Folders on the server you may use"}</p>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        <div className="min-h-32 flex-1 overflow-y-auto rounded-md border border-border">
          {current ? (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => void show(listing?.parent ?? null)}
            >
              <ChevronRight className="size-3.5 rotate-180" /> {listing?.parent ? "Up one folder" : "All starting folders"}
            </button>
          ) : null}
          {loading && !listing ? <p className="px-3 py-2 text-sm text-muted-foreground">Loading folders…</p> : null}
          {listing && listing.folders.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">No folders here.</p> : null}
          {listing?.folders.map((folder) => {
            // A starting point is a long absolute path; lead with its own name so two of them can be told apart.
            const startingPoint = listing.path === null;
            const label = startingPoint ? lastSegment(folder.path) : folder.name;
            return (
              <button
                key={folder.path}
                type="button"
                title={folder.path}
                data-folder-entry={label}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => void show(folder.path)}
              >
                <Folder className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block truncate">{label}</span>
                  {startingPoint ? <span className="block truncate font-mono text-[11px] text-muted-foreground">{folder.path}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
          <Button type="button" size="sm" disabled={!current || loading} onClick={() => { if (current) props.onChoose(current); }}>
            Use this folder
          </Button>
        </div>
      </div>
    </div>
  );
}
