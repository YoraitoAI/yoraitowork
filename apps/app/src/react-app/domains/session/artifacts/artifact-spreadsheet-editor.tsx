/** @jsxImportSource react */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { parseSpreadsheet, saveSpreadsheet, workbookSheetNames, type SpreadsheetRows } from "./artifact-spreadsheet-model";
import { cn } from "@/lib/utils";
import type { Data } from "./open-target";

type ArtifactSpreadsheetEditorProps = {
  className?: string;
  name: string;
  content: Data;
  saving?: boolean;
  readOnly?: boolean;
  /** Opens the file in the person's own spreadsheet app. Offered next to the reason a workbook is read-only. */
  onOpenExternally?: () => void;
  onSave: (payload: Data) => void | Promise<void>;
};

function cloneRows(rows: SpreadsheetRows): SpreadsheetRows {
  return rows.map((row) => [...row]);
}

function normalizeShape(rows: SpreadsheetRows): SpreadsheetRows {
  const width = Math.max(1, ...rows.map((row) => row.length));

  return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ""));
}

interface UseSpreadsheetProps {
  name: string;
  content: Data;
  sheet: number;
  sheetName?: string;
  onSave: (payload: Data) => void | Promise<void>;
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
function columnLetters(index: number): string {
  let value = index;
  let letters = "";
  do {
    letters = String.fromCharCode(65 + (value % 26)) + letters;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return letters;
}

/** A cell that reads as an amount: digits with optional thousands commas, decimals, a sign or brackets. */
const NUMERIC_CELL = /^\(?-?[\d,]+(\.\d+)?\)?%?$/;
const isNumericCell = (value: string) => value.trim() !== "" && NUMERIC_CELL.test(value.trim());

function useSpreadsheet({ name, content, sheet, sheetName, onSave }: UseSpreadsheetProps) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["artifact-spreadsheet", name, content, sheet] as const,
    queryFn: async () => normalizeShape(await parseSpreadsheet({ name, content, sheet })),
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  const [rows, setRows] = useState<SpreadsheetRows>([[""]]);
  const [baseRows, setBaseRows] = useState<SpreadsheetRows>([[""]]);
  const isDirty = useMemo(() => JSON.stringify(rows) !== JSON.stringify(baseRows), [baseRows, rows]);

  useEffect(() => {
    if (!data) {
      return;
    }

    setRows(data);
    setBaseRows(cloneRows(data));
  }, [data]);

  // The file as last saved. The next save patches that, not the copy the page loaded, or a second save would undo the first.
  const saved = useRef<Data | null>(null);
  useEffect(() => { saved.current = null; }, [content]);

  const { mutate: save, isPending: isSaving } = useMutation({
    mutationFn: async () => {
      const serialized = await saveSpreadsheet({ name, content: saved.current ?? content, rows, baseRows, sheetName });
      saved.current = serialized;

      await onSave(serialized);
    },
    onSuccess: () => {
      setBaseRows(cloneRows(rows));
    },
  });

  const updateCell = (rowIndex: number, columnIndex: number, value: string) => {
    setRows((current) => {
      const next = cloneRows(current);

      next[rowIndex] = [...(next[rowIndex] ?? [])];
      next[rowIndex][columnIndex] = value;

      return normalizeShape(next);
    });
  };

  const addRow = () => setRows((current) => [...current, Array.from({ length: Math.max(1, current[0]?.length ?? 1) }, () => "")]);
  const addColumn = () => setRows((current) => current.map((row) => [...row, ""]));
  const discard = () => setRows(cloneRows(baseRows));

  return { rows, error, isLoading, updateCell, addRow, addColumn, discard, isDirty, save, isSaving };
}

/** Why the grid cannot be edited here, in words the person can act on. */
export function readOnlyReason(readOnly: boolean | undefined, sheetCount: number): string {
  if (readOnly) return "Read-only";
  return `Read-only: this workbook has ${sheetCount} sheets, and saving here would drop all but one.`;
}

export function ArtifactSpreadsheetEditor(props: ArtifactSpreadsheetEditorProps) {
  const [sheet, setSheet] = useState(0);
  const { data: sheetNames } = useQuery({
    queryKey: ["artifact-spreadsheet-sheets", props.name, props.content] as const,
    queryFn: () => workbookSheetNames({ name: props.name, content: props.content }),
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  const names = sheetNames ?? [];
  // Saving writes one sheet back, so a workbook with several sheets is read-only rather than losing the others.
  const multiSheet = names.length > 1;
  const readOnly = Boolean(props.readOnly) || multiSheet;
  const { rows, error, isLoading, updateCell, addRow, addColumn, discard, isDirty, save, isSaving } = useSpreadsheet({ ...props, sheet, sheetName: names[sheet] });
  const saving = props.saving || isSaving;

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        {error instanceof Error ? error.message : "Failed to parse spreadsheet"}
      </div>
    );
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col", props.className)}>
      <div className="flex shrink-0 items-center gap-2 px-3 py-2 border-b border-border">
        {readOnly ? (
          <>
            <span className="text-xs text-muted-foreground" data-sheet-readonly>{readOnlyReason(props.readOnly, names.length)}</span>
            {props.onOpenExternally ? <Button variant="ghost" size="xs" onClick={props.onOpenExternally}>Open in spreadsheet app</Button> : null}
          </>
        ) : (
          <>
            <Button variant="ghost" size="xs" onClick={addRow}><Plus className="size-3" /> Row</Button>
            <Button variant="ghost" size="xs" onClick={addColumn}><Plus className="size-3" /> Column</Button>
            <div className="min-w-0 flex-1" />
            <Button variant="ghost" size="xs" onClick={discard} disabled={!isDirty || saving}>Discard</Button>
            <Button variant="default" size="xs" onClick={() => save()} disabled={!isDirty || saving}>{saving ? "Saving" : "Save"}</Button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-background">
            <tr>
              <th className="w-10 border-b border-border bg-muted/40" aria-label="Row" />
              {(rows[0] ?? []).map((_, columnIndex) => (
                <th key={columnIndex} scope="col" className="border-b border-l border-border bg-muted/40 px-2 py-1 text-center font-normal text-muted-foreground">
                  {columnLetters(columnIndex)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <th scope="row" className="w-10 border-b border-border bg-muted/40 px-1 text-center font-normal tabular-nums text-muted-foreground">{rowIndex + 1}</th>
                {row.map((cell, columnIndex) => (
                  <td key={columnIndex} className="border-b border-l border-border p-0 align-top">
                    <input
                      className={cn(
                        "h-8 w-full min-w-[120px] bg-transparent px-2 text-foreground outline-none focus:bg-muted/50",
                        isNumericCell(cell) && "text-right font-mono tabular-nums",
                      )}
                      value={cell}
                      readOnly={readOnly}
                      aria-label={`${columnLetters(columnIndex)}${rowIndex + 1}`}
                      onChange={(event) => updateCell(rowIndex, columnIndex, event.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {multiSheet ? (
        <div role="tablist" aria-label="Sheets" className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-border px-2 py-1" data-testid="sheet-tabs">
          {names.map((sheetName, index) => (
            <button
              key={`${sheetName}-${index}`}
              type="button"
              role="tab"
              aria-selected={index === sheet}
              className={cn(
                "h-7 shrink-0 rounded-md px-2.5 text-xs text-muted-foreground hover:bg-muted/60 focus-visible:outline focus-visible:outline-2",
                index === sheet && "bg-muted font-medium text-foreground",
              )}
              onClick={() => setSheet(index)}
            >
              {sheetName}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
